#include "QuickJSRuntime.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int request_handler(void *context, const char *request_json, char **response_json) {
  (void)context;
  const char *body = NULL;
  if (strstr(request_json, "https://example.test/path/nested/dep.js")) {
    body = "import { base } from '../shared.js'; export const value = base + 2;";
  } else if (strstr(request_json, "https://example.test/path/shared.js")) {
    body = "export const base = 40;";
  } else if (strstr(request_json, "https://cdn.example.test/dir/module.js")) {
    body = "export const network = 3;";
  } else if (strstr(request_json, "https://example.test/root.js")) {
    body = "export const root = 7;";
  } else if (strstr(request_json, "https://example.test/path/dynamic.js")) {
    body = "export const extra = 2;";
  } else {
    fprintf(stderr, "Unexpected module request: %s\n", request_json);
    return -1;
  }
  if (!strstr(request_json, "Bearer module-test")) {
    fprintf(stderr, "Configured request headers were not forwarded.\n");
    return -1;
  }
  const char *prefix = "{\"ok\":true,\"status\":200,\"body\":\"";
  const char *suffix = "\"}";
  size_t size = strlen(prefix) + strlen(body) + strlen(suffix) + 1;
  *response_json = (char *)malloc(size);
  if (*response_json == NULL) return -1;
  snprintf(*response_json, size, "%s%s%s", prefix, body, suffix);
  return 0;
}

int main(void) {
  MarcoQuickJSSession *session = MarcoQuickJSCreateSession(0, 0);
  if (session == NULL) return 10;
  MarcoQuickJSSetHTTPRequestHandler(session, request_handler, NULL);

  const char *headers = "globalThis.__marcoDefaultHeaders = { Authorization: 'Bearer module-test' };";
  char *result = NULL;
  char *message = NULL;
  MarcoQuickJSStatus status = MarcoQuickJSEvaluate(
    session, headers, strlen(headers), 10000, &result, &message
  );
  if (status != MARCO_QUICKJS_STATUS_OK) goto fail;
  MarcoQuickJSFreeString(result); result = NULL;

  const char *entry = "import { value } from './nested/dep.js'; import {network} from '//cdn.example.test/dir/module.js'; export default class Spider { async init(){ const dynamic = await import('./dynamic.js'); globalThis.__moduleValue = value + dynamic.extra + network; } }";
  status = MarcoQuickJSEvaluateModule(
    session, entry, strlen(entry), "https://example.test/path/main.js?token=path/ignore",
    10000, &result, &message
  );
  if (status != MARCO_QUICKJS_STATUS_OK) goto fail;
  MarcoQuickJSFreeString(result); result = NULL;

  const char *probe = "(async function(){ const spider = new __marcoModuleNamespace.default(); await spider.init(); return globalThis.__moduleValue; })()";
  status = MarcoQuickJSEvaluate(session, probe, strlen(probe), 10000, &result, &message);
  if (status != MARCO_QUICKJS_STATUS_OK) goto fail;
  if (result == NULL || strcmp(result, "47") != 0) {
    fprintf(stderr, "Unexpected module result: %s\n", result ? result : "null");
    return 12;
  }

  MarcoQuickJSFreeString(result); result = NULL;
  const char *root_entry = "import {root} from './root.js'; export const value = root;";
  status = MarcoQuickJSEvaluateModule(session, root_entry, strlen(root_entry),
    "https://example.test?token=a/b", 10000, &result, &message);
  if (status != MARCO_QUICKJS_STATUS_OK) goto fail;
  MarcoQuickJSFreeString(result); result = NULL;
  const char *root_probe = "__marcoModuleNamespace.value";
  status = MarcoQuickJSEvaluate(session, root_probe, strlen(root_probe), 10000, &result, &message);
  if (status != MARCO_QUICKJS_STATUS_OK || !result || strcmp(result, "7") != 0) goto fail;
  MarcoQuickJSFreeString(result); result = NULL;

  const char *zip_files =
    "globalThis.__marcoZipModules = Object.create(null);"
    "__marcoZipModules['https://local-spider.invalid/dir/dep.js'] = "
    "'import {value} from \"../data.js\"; export const answer = value + 2;';"
    "__marcoZipModules['https://local-spider.invalid/data.js'] = 'export const value = 40;';";
  status = MarcoQuickJSEvaluate(session, zip_files, strlen(zip_files), 10000, &result, &message);
  if (status != MARCO_QUICKJS_STATUS_OK) goto fail;
  MarcoQuickJSFreeString(result); result = NULL;
  const char *zip_entry = "import {answer} from './dep.js'; export {answer};";
  status = MarcoQuickJSEvaluateModule(session, zip_entry, strlen(zip_entry),
    "https://local-spider.invalid/dir/main.js", 10000, &result, &message);
  if (status != MARCO_QUICKJS_STATUS_OK) goto fail;
  MarcoQuickJSFreeString(result); result = NULL;
  const char *zip_probe = "__marcoModuleNamespace.answer";
  status = MarcoQuickJSEvaluate(session, zip_probe, strlen(zip_probe), 10000, &result, &message);
  if (status != MARCO_QUICKJS_STATUS_OK || !result || strcmp(result, "42") != 0) goto fail;
  MarcoQuickJSFreeString(result);
  MarcoQuickJSFreeString(message);
  MarcoQuickJSDestroySession(session);
  puts("QuickJS ES Module native smoke test passed: nested static/dynamic imports, namespace, headers.");
  return 0;

fail:
  fprintf(stderr, "QuickJS module smoke test failed (%d): %s\n", (int)status, message ? message : "");
  MarcoQuickJSFreeString(result);
  MarcoQuickJSFreeString(message);
  MarcoQuickJSDestroySession(session);
  return 11;
}
