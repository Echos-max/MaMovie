// Local test harness. The Node test services loopback HTTP requests.
#include "QuickJSRuntime.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int respond(void *context, const char *request, char **response) {
  (void)context;
  if (strstr(request, "http://127.0.0.1:")) {
    printf("HTTP %s\n", request);
    fflush(stdout);
    size_t length;
    if (scanf("%zu", &length) != 1 || getchar() != '\n' || length > 2097152) return -1;
    *response = calloc(length + 1, 1);
    if (*response && fread(*response, 1, length, stdin) == length) return 0;
    free(*response);
    *response = NULL;
    return -1;
  }
  if (!strstr(request,"example.test/api") || !strstr(request,"fixture=yes")) return -1;
  *response = strdup(strstr(request,"example.test/api/series")
    ? "{\"ok\":true,\"status\":200,\"body\":\"<h1>Series</h1><span>A</span><span>B</span>"
      "<section><a href='/a1.m3u8'>1</a><a href='/a2.m3u8'>2</a></section>"
      "<section><a href='/b1.m3u8'>1</a><a href='/b2.m3u8'>2</a></section>\"}"
    : "{\"ok\":true,\"status\":200,\"body\":\"ok\"}");
  return *response ? 0 : -1;
}
int main(void) {
  MarcoQuickJSSession *session = MarcoQuickJSCreateSession(0,0);
  if (!session) return 1;
  MarcoQuickJSSetHTTPRequestHandler(session,respond,NULL);
  size_t length;
  char mode;
  while (scanf("%c%zu", &mode, &length)==2 && getchar()=='\n' && length <= 2097152) {
    char *source=calloc(length+1,1), *message=NULL,*result=NULL;
    if (!source || fread(source,1,length,stdin)!=length) return 2;
    int status;
    if (mode=='R') {
      char *newline = strchr(source, '\n');
      if (!newline) return 2;
      *newline = '\0';
      status = MarcoQuickJSEvaluateModule(session, newline + 1, length - (size_t)(newline + 1 - source),
        source, 5000, &result, &message);
    } else status = mode=='M' || mode=='Z'
      ? MarcoQuickJSEvaluateModule(session,source,length,
          mode=='Z' ? "https://local-spider.invalid/root/entry.mjs" : "https://example.test/port.js",5000,&result,&message)
      : MarcoQuickJSEvaluate(session,source,length,5000,&result,&message);
    free(source);
    if (status) fprintf(stderr,"%s\n",message ? message : "Unknown error");
    puts(status ? "ERROR" : result ? result : "null");
    fflush(stdout);
    MarcoQuickJSFreeString(result);
    MarcoQuickJSFreeString(message);
  }
  MarcoQuickJSDestroySession(session);
  return 0;
}
