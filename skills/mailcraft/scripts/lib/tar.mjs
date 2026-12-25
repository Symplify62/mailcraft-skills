import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, normalize, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'

function readNullTerminated(buf, start, length) {
  const slice = buf.subarray(start, start + length)
  const zero = slice.indexOf(0)
  return (zero === -1 ? slice : slice.subarray(0, zero)).toString('utf8')
}

function readOctal(buf, start, length) {
  const raw = readNullTerminated(buf, start, length).trim()
  if (!raw) return 0
  return Number.parseInt(raw, 8) || 0
}

/**
 * Pure-JS safe POSIX USTAR .tar.gz extractor.
 * Rejects path traversal, absolute paths, and non-regular/non-directory entries.
 */
export function extractTarGzBuffer(gzipBuffer, targetDir) {
  const tar = gunzipSync(gzipBuffer)
  const root = resolve(targetDir)
  mkdirSync(root, { recursive: true })

  const extractedFiles = []
  let offset = 0

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    let allZero = true
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false
        break
      }
    }
    if (allZero) break

    const name = readNullTerminated(header, 0, 100)
    const mode = readOctal(header, 100, 8)
    const size = readOctal(header, 124, 12)
    const typeFlag = String.fromCharCode(header[156] || 0)
    const prefix = readNullTerminated(header, 345, 155)
    offset += 512

    const relRaw = prefix ? `${prefix}/${name}` : name
    const cleanRel = normalize(relRaw).replace(/^(\.\/)+/, '')
    if (!cleanRel || cleanRel === '.' || isAbsolute(cleanRel) || cleanRel.startsWith('..') || cleanRel.includes(`..${sep}`)) {
      throw new Error(`Unsafe archive entry path rejected: ${relRaw}`)
    }

    const destPath = resolve(root, cleanRel)
    if (destPath !== root && !destPath.startsWith(`${root}${sep}`)) {
      throw new Error(`Archive path escapes target root: ${relRaw}`)
    }

    const dataStart = offset
    const dataEnd = offset + size
    if (dataEnd > tar.length) {
      throw new Error(`Truncated tar entry: ${relRaw}`)
    }

    if (typeFlag === '5') {
      mkdirSync(destPath, { recursive: true })
    } else if (typeFlag === '0' || typeFlag === '\0') {
      mkdirSync(dirname(destPath), { recursive: true })
      writeFileSync(destPath, tar.subarray(dataStart, dataEnd))
      if (mode) {
        try {
          chmodSync(destPath, mode & 0o777)
        } catch {
          // ignore on Windows
        }
      }
      extractedFiles.push(cleanRel)
    }

    const blocks = Math.ceil(size / 512)
    offset += blocks * 512
  }

  return extractedFiles
}
