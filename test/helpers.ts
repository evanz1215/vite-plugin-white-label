import fs from "fs/promises";
import os from "os";
import path from "path";
import { onTestFinished } from "vitest";

/**
 * 建立暫存目錄,並在測試結束時刪除(斷言失敗也一樣),不會留下垃圾目錄。
 * 只能在測試執行期間呼叫(onTestFinished 的限制)。
 */
export const tempDir = async (prefix: string) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  onTestFinished(() =>
    fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }),
  );
  return dir;
};
