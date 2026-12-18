export async function disposePdfTask(task: { destroy: () => Promise<void> } | null, document: { cleanup: () => unknown } | null) {
  try { await document?.cleanup(); } catch { /* Still destroy the loading task. */ }
  try { await task?.destroy(); } catch { /* Cleanup must not hide an inspection result. */ }
}
