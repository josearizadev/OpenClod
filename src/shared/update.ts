/**
 * Estado de la actualización de la app. Solo la versión instalada busca actualizaciones: en
 * desarrollo el estado es siempre `disabled`.
 */
export type UpdateStatus =
  | { state: 'disabled' }
  | { state: 'idle' }
  | { state: 'checking' }
  /** No hay versión nueva; `checkedAt` en ISO. */
  | { state: 'latest'; checkedAt: string }
  /** `skipped`: es la versión que el usuario omitió (no se avisa ni se instala al salir). */
  | { state: 'downloading'; version: string; percent: number; skipped?: true }
  /** Descargada: se instala al reiniciar o, si no está omitida, al salir de la app. */
  | { state: 'ready'; version: string; skipped?: true }
  | { state: 'error'; message: string }
