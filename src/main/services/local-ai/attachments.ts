import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import {
  ATTACHMENTS_MAX_CHARS,
  type CreateJobInput,
  type CreateJobRequest,
  type JobAttachment
} from '../../../shared/local-ai'
import { t } from '../../i18n'
import { isSecretName } from '../file-access'
import { isInside } from '../paths'
import { DelineanteError } from './config'

/**
 * Adjuntos de un encargo. Los del compositor llegan como rutas del disco: aquí se lee su texto.
 * Solo texto (el Delineante no ve imágenes), nada de la carpeta de Claude Code ni de archivos con
 * secretos, y como mucho 200 KB entre todos.
 */

function reject(message: string): never {
  throw new DelineanteError('INVALID_ARGS', message)
}

async function readAttachment(path: string, name: string, claudeDir: string): Promise<string> {
  if (!isAbsolute(path)) reject(t('«{name}» no tiene una ruta válida.', { name }))
  let real: string
  let size: number
  try {
    real = await realpath(path)
    const info = await stat(real)
    if (!info.isFile()) throw new Error('no es un archivo')
    size = info.size
  } catch {
    reject(t('«{name}» ya no existe o no es un archivo.', { name }))
  }
  const claudeReal = await realpath(claudeDir).catch(() => claudeDir)
  if (isInside(real, claudeReal))
    reject(t('No se pueden adjuntar archivos de la carpeta de Claude Code.'))
  if (isSecretName(real)) reject(t('«{name}» puede contener secretos: no se adjunta.', { name }))
  // Con tantos bytes el texto pasa seguro del tope: no se lee un archivo enorme para nada.
  if (size > ATTACHMENTS_MAX_CHARS * 4) reject(t('Los adjuntos pasan de 200 KB.'))
  const data = await readFile(real)
  if (data.includes(0))
    reject(t('«{name}» no es un archivo de texto: el Delineante solo lee texto.', { name }))
  return data.toString('utf8')
}

/** El encargo con el texto de cada adjunto; lanza `DelineanteError` con el motivo. */
export async function resolveAttachments(
  input: CreateJobRequest,
  opts: { claudeDir: string }
): Promise<CreateJobInput> {
  const attachments: JobAttachment[] = []
  for (const attachment of input.attachments) {
    attachments.push(
      'text' in attachment
        ? attachment
        : {
            name: attachment.name,
            text: await readAttachment(attachment.path, attachment.name, opts.claudeDir)
          }
    )
  }
  const chars = attachments.reduce((sum, a) => sum + a.text.length, 0)
  if (chars > ATTACHMENTS_MAX_CHARS) reject(t('Los adjuntos pasan de 200 KB.'))
  return { ...input, attachments }
}
