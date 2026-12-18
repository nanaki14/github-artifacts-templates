import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

/**
 * このモジュールがコマンドとして直接実行されたかを返す。
 * スキルはシンボリックリンク経由で実行されることがあるので、両方の実体のパスで比べる。
 */
export function isMain(importMetaUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(importMetaUrl));
  } catch {
    return false;
  }
}
