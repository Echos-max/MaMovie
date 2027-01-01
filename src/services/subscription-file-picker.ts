import { decodeUtf8Bytes } from './subscription-parser';
import { MAX_SUBSCRIPTION_ZIP_SIZE } from './subscription-zip';
import { MAX_LOCAL_SCRIPT_SIZE } from './script-extension-config';

export async function pickSourceFile(type: string[], budget: number) {
  const { getDocumentAsync } = await import('expo-document-picker');
  const result = await getDocumentAsync({
    type,
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled) return null;

  const asset = result.assets[0];
  if (!asset) throw new Error('没有读取到选中的配置文件。');
  if ((asset.size ?? 0) > budget) throw new Error(`文件超过 ${budget / 1024 / 1024} MB。`);

  if (asset.file) {
    if (asset.file.size > budget) throw new Error(`文件超过 ${budget / 1024 / 1024} MB。`);
    return { name: asset.name, bytes: new Uint8Array(await asset.file.arrayBuffer()) };
  }

  const { File } = await import('expo-file-system');
  const file = new File(asset.uri);
  if (file.size > budget) throw new Error(`文件超过 ${budget / 1024 / 1024} MB。`);
  return { name: asset.name, bytes: await file.bytes() };
}

export function pickSubscriptionFile() {
  return pickSourceFile(['*/*'], MAX_SUBSCRIPTION_ZIP_SIZE);
}

export async function pickScriptFile() {
  const file = await pickSourceFile(['*/*'], MAX_LOCAL_SCRIPT_SIZE);
  if (!file) return null;
  if (!/\.(?:js|mjs|cjs|py)$/i.test(file.name)) throw new Error('请选择 JS、MJS、CJS 或 Python 脚本。');
  return { name: file.name, text: decodeUtf8Bytes(file.bytes).replace(/^\uFEFF/, '') };
}

