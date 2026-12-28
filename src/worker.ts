import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync, statSync } from 'node:fs'
import { readFile, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import type { OrcaWorkerApi } from 'orca/worker'

const execFileAsync = promisify(execFile)

interface PsAgent {
  paneKey?: string | null
  orcaSessionId?: string | null
  parentPaneKey?: string | null
  stateStartedAt?: number | null
  agentType?: string | null
  taskTitle?: string | null
  conversationName?: string | null
  displayName?: string | null
  prompt?: string | null
  activity?: { listed?: boolean; title?: string | null; childOf?: string | null } | null
}

interface PsWorktree {
  worktreeId?: string
  path?: string
  parentWorktreeId?: string | null
  agents?: PsAgent[]
}

interface PsAgentInfo {
  tabTitle: string
  title: string
  listed: boolean
  isSubagent: boolean
  paneKey: string | null
  orcaSessionId: string | null
  parentPaneKey: string | null
  prompt: string
}

interface PsTitleIndex {
  bySession: Map<string, PsAgentInfo>
  byPane: Map<string, PsAgentInfo>
  byKey: Map<string, string>
  byTime: Map<string, PsAgentInfo>
  byWs: Map<string, string>
  /** path or worktree id -> parent worktree id */
  parentWorktreeByKey: Map<string, string>
  pathByWorktreeId: Map<string, string>
}

let psCache: { at: number; index: PsTitleIndex } | null = null

function orcaBins(): string[] {
  return [
    process.env.ORCA_CLI_COMMAND,
    '/Applications/Orca.app/Contents/Resources/bin/orca',
    '/usr/local/bin/orca',
    '/opt/homebrew/bin/orca',
    'orca'
  ].filter((c): c is string => Boolean(c))
}

async function runOrca(args: string[], timeout = 8000): Promise<string> {
  let lastErr: unknown = null
  for (const bin of orcaBins()) {
    try {
      const { stdout } = await execFileAsync(bin, args, {
        timeout,
        maxBuffer: 8 * 1024 * 1024
      })
      return stdout
    } catch (err) {
      // A failed click or chat open may already have reached the desktop.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      lastErr = err
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('orca cli failed')
}

function listOpenSessionIds(): Set<string> {
  const dbPath = join(homedir(), 'Library', 'Application Support', 'orca', 'agent-session-domain.db')
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const ids = new Set<string>()
    const rows = db.prepare(`
      SELECT t.session_id, r.record_json
      FROM agent_session_tabs t
      LEFT JOIN agent_session_records r ON r.session_id = t.session_id
    `).all() as { session_id: string; record_json?: string }[]
    for (const row of rows) {
      ids.add(String(row.session_id))
      if (!row.record_json) continue
      try {
        const record = JSON.parse(row.record_json) as {
          providerHandleChain?: Array<{ handle?: { nativeId?: string; sessionId?: string; threadId?: string } }>
        }
        for (const link of record.providerHandleChain ?? []) {
          for (const id of [link.handle?.nativeId, link.handle?.sessionId, link.handle?.threadId]) {
            if (id) ids.add(id)
          }
        }
      } catch {
        // Ignore malformed metadata and retain the tab's Orca session id.
      }
    }
    return ids
  } finally {
    db.close()
  }
}



function cleanPsPrompt(raw?: string | null): string {
  if (!raw) return ''
  let s = raw.replace(/\s+/g, ' ').trim()
  if (!s) return ''
  const subjMatch = s.match(/Subject:\s*([^─\n]+)/i)
  if (s.startsWith('──── From:') && subjMatch?.[1]) {
    s = subjMatch[1].trim()
  }
  s = s.replace(/^(?:\[Image #\d+\]\s*)+/i, '').trim()
  if (s.startsWith('You are working inside Orca')) return ''
  return s.length > 60 ? `${s.slice(0, 58)}…` : s
}

function pickPsAgentTitle(ag: PsAgent): string {
  const taskTitle = (ag.taskTitle || '').trim()
  if (taskTitle) return taskTitle
  const displayName = (ag.displayName || '').trim()
  if (displayName) return displayName
  const actTitle = (ag.activity?.title || '').trim()
  const prompt = cleanPsPrompt(ag.prompt)
  if (actTitle && actTitle.toLowerCase() !== 'home') return actTitle
  if (prompt) return prompt
  return actTitle
}

async function fetchWorktreePsTitles(force = false): Promise<PsTitleIndex> {
  const now = Date.now()
  if (!force && psCache && now - psCache.at < 3000) return psCache.index
  const index: PsTitleIndex = {
    bySession: new Map(),
    byPane: new Map(),
    byKey: new Map(),
    byTime: new Map(),
    byWs: new Map(),
    parentWorktreeByKey: new Map(),
    pathByWorktreeId: new Map()
  }
  for (const bin of orcaBins()) {
    try {
      const { stdout } = await execFileAsync(bin, ['worktree', 'ps', '--since', '7d', '--json'], {
        timeout: 4000,
        maxBuffer: 8 * 1024 * 1024
      })
      const parsed = JSON.parse(stdout) as { result?: { worktrees?: PsWorktree[] } }
      for (const wt of parsed.result?.worktrees ?? []) {
        const wsKeys = [wt.worktreeId, wt.path].filter((k): k is string => Boolean(k))
        if (wt.worktreeId && wt.path) index.pathByWorktreeId.set(wt.worktreeId, wt.path)
        if (wt.parentWorktreeId) {
          for (const wsKey of wsKeys) index.parentWorktreeByKey.set(wsKey, wt.parentWorktreeId)
        }
        for (const ag of wt.agents ?? []) {
          const title = pickPsAgentTitle(ag)
          const parentPaneKey = ag.parentPaneKey || ag.activity?.childOf || null
          const info: PsAgentInfo = {
            tabTitle: ag.conversationName?.trim() || ag.activity?.title?.trim() || title,
            title,
            listed: ag.activity?.listed !== false,
            isSubagent: Boolean(parentPaneKey),
            paneKey: ag.paneKey || null,
            orcaSessionId: ag.orcaSessionId || null,
            parentPaneKey,
            prompt: ag.prompt || ''
          }
          if (ag.orcaSessionId) {
            index.bySession.set(ag.orcaSessionId, info)
          }
          if (ag.paneKey) {
            index.byPane.set(ag.paneKey, info)
          }
          for (const wsKey of wsKeys) {
            if (ag.stateStartedAt) {
              index.byTime.set(`${wsKey}|t:${ag.stateStartedAt}`, info)
              if (title) index.byKey.set(`${wsKey}|t:${ag.stateStartedAt}`, title)
            }
            if (title && ag.agentType && !index.byKey.has(`${wsKey}|a:${ag.agentType}`)) {
              index.byKey.set(`${wsKey}|a:${ag.agentType}`, title)
            }
            if (title && !index.byWs.has(wsKey)) {
              index.byWs.set(wsKey, title)
            }
          }
        }
      }
      psCache = { at: now, index }
      return index
    } catch {
      // try next candidate
    }
  }
  return psCache ? psCache.index : index
}

export type OfficeState = 'working' | 'needs-you' | 'done' | 'error' | 'idle'

const CUSTOM_AVATAR_FILES: ReadonlyArray<{ name: string; mime: string }> = [
  { name: 'avatar.png', mime: 'image/png' },
  { name: 'avatar.webp', mime: 'image/webp' },
  { name: 'avatar.jpg', mime: 'image/jpeg' },
  { name: 'avatar.jpeg', mime: 'image/jpeg' },
  { name: 'avatar.gif', mime: 'image/gif' }
]
const MAX_AVATAR_SOURCE_BYTES = 5 * 1024 * 1024
const MAX_AVATAR_RAW_FALLBACK_BYTES = 1024 * 1024
const AVATAR_THUMB_PX = 128
const MAX_CUSTOM_AVATAR_CACHE = 64

interface CustomAvatarMeta {
  filePath: string
  mime: string
  mtimeMs: number
  size: number
}

interface CustomAvatarResult {
  ok: true
  key: string
  dataUrl: string
  mime: string
}

const customAvatarFiles = new Map<string, CustomAvatarMeta>()
const customAvatarDataCache = new Map<string, CustomAvatarResult>()
const customAvatarInflight = new Map<
  string,
  Promise<CustomAvatarResult | { ok: false; key: string; reason: string }>
>()

function findCustomAvatarFile(dir: string): CustomAvatarMeta | null {
  for (const candidate of CUSTOM_AVATAR_FILES) {
    const filePath = join(dir, candidate.name)
    try {
      const st = statSync(filePath)
      if (st.isFile() && st.size > 0 && st.size <= MAX_AVATAR_SOURCE_BYTES) {
        return { filePath, mime: candidate.mime, mtimeMs: st.mtimeMs, size: st.size }
      }
    } catch {
      // try next extension
    }
  }
  return null
}

function rememberCustomAvatar(key: string, meta: CustomAvatarMeta): void {
  customAvatarFiles.delete(key)
  customAvatarFiles.set(key, meta)
  while (customAvatarFiles.size > MAX_CUSTOM_AVATAR_CACHE) {
    const oldest = customAvatarFiles.keys().next().value
    if (oldest === undefined) break
    customAvatarFiles.delete(oldest)
    customAvatarDataCache.delete(oldest)
  }
}

async function loadCustomAvatar(
  key: string
): Promise<CustomAvatarResult | { ok: false; key: string; reason: string }> {
  const cached = customAvatarDataCache.get(key)
  if (cached) {
    customAvatarDataCache.delete(key)
    customAvatarDataCache.set(key, cached)
    return cached
  }
  const inflight = customAvatarInflight.get(key)
  if (inflight) return inflight

  const meta = customAvatarFiles.get(key)
  if (!meta) return { ok: false, key, reason: 'not_found' }

  const task = (async (): Promise<CustomAvatarResult | { ok: false; key: string; reason: string }> => {
    try {
      const st = statSync(meta.filePath)
      if (!st.isFile() || st.size <= 0 || st.size > MAX_AVATAR_SOURCE_BYTES) {
        return { ok: false, key, reason: 'invalid_file' }
      }
      let buf: Buffer | null = null
      let mime = meta.mime

      if (process.platform === 'darwin') {
        const tmpOut = join(
          tmpdir(),
          `orca-pixel-office-av-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`
        )
        try {
          await execFileAsync(
            '/usr/bin/sips',
            ['-s', 'format', 'png', '-Z', String(AVATAR_THUMB_PX), meta.filePath, '--out', tmpOut],
            { timeout: 5000 }
          )
          const thumb = await readFile(tmpOut)
          if (thumb.length > 0 && thumb.length <= MAX_AVATAR_RAW_FALLBACK_BYTES) {
            buf = thumb
            mime = 'image/png'
          }
        } catch {
          // fall through to raw file fallback
        } finally {
          await unlink(tmpOut).catch(() => {})
        }
      }

      if (!buf) {
        if (st.size > MAX_AVATAR_RAW_FALLBACK_BYTES) {
          return { ok: false, key, reason: 'too_large' }
        }
        const raw = await readFile(meta.filePath)
        if (raw.length <= 0 || raw.length > MAX_AVATAR_RAW_FALLBACK_BYTES) {
          return { ok: false, key, reason: 'too_large' }
        }
        buf = raw
      }

      const result: CustomAvatarResult = {
        ok: true,
        key,
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        mime
      }
      customAvatarDataCache.set(key, result)
      while (customAvatarDataCache.size > MAX_CUSTOM_AVATAR_CACHE) {
        const oldest = customAvatarDataCache.keys().next().value
        if (oldest === undefined) break
        customAvatarDataCache.delete(oldest)
      }
      return result
    } catch {
      return { ok: false, key, reason: 'read_failed' }
    } finally {
      customAvatarInflight.delete(key)
    }
  })()

  customAvatarInflight.set(key, task)
  return task
}

function readBotAvatar(wsPath: unknown): {
  avatar: string | null
  avatarColor: string | null
  avatarKey: string | null
  botId: string | null
} {
  const none = { avatar: null, avatarColor: null, avatarKey: null, botId: null }
  if (typeof wsPath !== 'string' || !wsPath.includes('/.orca/bots/')) return none
  let dir = wsPath
  for (let i = 0; i < 4; i++) {
    try {
      const j = JSON.parse(readFileSync(join(dir, 'bot.json'), 'utf8')) as {
        id?: string
        avatar?: string
        avatarColor?: string | null
        avatarRevision?: number | string | null
      }
      const rawAvatar = typeof j.avatar === 'string' ? j.avatar : ''
      const mascotMatch = /^mascot:([A-Z][0-9])$/.exec(rawAvatar)
      if (mascotMatch) {
        return {
          avatar: mascotMatch[1],
          avatarColor: j.avatarColor || null,
          avatarKey: null,
          botId: j.id || null
        }
      }
      const uploadMatch = /^upload:([A-Za-z0-9._-]+)$/.exec(rawAvatar)
      if (uploadMatch) {
        const meta = findCustomAvatarFile(dir)
        if (meta) {
          const rev = j.avatarRevision != null ? String(j.avatarRevision) : '0'
          const avatarKey = `${rawAvatar}:r${rev}:${Math.floor(meta.mtimeMs)}-${meta.size}`
          rememberCustomAvatar(avatarKey, meta)
          return {
            avatar: rawAvatar,
            avatarColor: j.avatarColor || null,
            avatarKey,
            botId: j.id || null
          }
        }
      }
      return {
        avatar: null,
        avatarColor: j.avatarColor || null,
        avatarKey: null,
        botId: j.id || null
      }
    } catch {
      const up = dirname(dir)
      if (up === dir || !up.includes('/.orca/bots')) break
      dir = up
    }
  }
  return none
}

export interface OfficeMember {
  id: string
  name: string
  workspaceId: string
  workspaceName: string
  project: string
  isBot: boolean
  avatar: string | null
  avatarColor: string | null
  avatarKey: string | null
  isSubagent: boolean
  isWorker: boolean
  parentId: string | null
  parentPaneKey: string | null
  /** Office member ids this agent @-mentioned (bot names in the current prompt). */
  mentionIds: string[]
  /** Parent workspace id when this workspace is nested under another, as in the sidebar. */
  nestParentWorkspaceId: string | null
  branch: string | null
  kind: 'agent' | 'workspace'
  agentKind: string | null
  terminalId: string | null
  sessionId: string | null
  orcaSessionId: string | null
  state: OfficeState
  rawState: string
  taskTitle: string
  sinceAt: number | null
  unread: boolean
  terminalCount: number
  focused: boolean
  hostId?: string | null
  hostName?: string | null
  isRemote?: boolean
  remoteFolderId?: string
}

export interface RemoteHostInfo {
  id: string
  name: string
  kind: 'environment' | 'ssh'
  platform?: string | null
  selector: string
  online: boolean
  projectCount: number
}

export interface CommandLink {
  id: string
  fromMemberId: string
  fromName: string
  fromWorkspaceId: string
  fromOrcaSessionId: string | null
  fromTerminalId: string | null
  targetType: 'member' | 'bot-zone' | 'project-zone'
  toMemberId: string | null
  toName: string
  toWorkspaceId: string | null
  toZoneId: string
  toZoneTitle: string
  toOrcaSessionId: string | null
  toTerminalId: string | null
  subject: string
  prompt: string
  agentKind: string | null
  status: 'dispatched' | 'failed'
  error?: string
  createdAt: number
  /** Target's sinceAt snapshot at dispatch time, used to detect fast completions. */
  initialTargetSinceAt?: number | null
  /** True once the target has been observed in an active state after dispatch. */
  observedActive?: boolean
}

const COMMAND_LINKS_STORAGE_KEY = 'pixel-office.commandLinks.v1'
const MAX_COMMAND_LINKS = 100
const COMMAND_LINK_STARTUP_GRACE_MS = 20 * 1000
const COMMAND_LINK_MANUAL_REFRESH_GRACE_MS = 3 * 1000
const COMMAND_LINK_FAILED_TTL_MS = 60 * 1000
let cachedCommandLinks: CommandLink[] | null = null

export function normalizeSessionId(id?: string | null): string | null {
  if (!id) return null
  const normalized = id.trim().replace(/^orca_session_id:/i, '')
  return normalized || null
}

function isActiveOfficeState(state: OfficeState): boolean {
  return state === 'working' || state === 'needs-you' || state === 'error'
}

function isSettledOfficeState(state: OfficeState): boolean {
  return state === 'done' || state === 'idle'
}

export function findCommandSourceMember(link: CommandLink, members: OfficeMember[]): OfficeMember | null {
  const byId = members.find((m) => m.id === link.fromMemberId)
  if (byId) return byId
  const fromSess = normalizeSessionId(link.fromOrcaSessionId)
  if (fromSess) {
    const bySess = members.find(
      (m) => normalizeSessionId(m.orcaSessionId) === fromSess || normalizeSessionId(m.sessionId) === fromSess
    )
    if (bySess) return bySess
  }
  if (link.fromTerminalId) {
    const byTerm = members.find((m) => m.terminalId === link.fromTerminalId)
    if (byTerm) return byTerm
  }
  return null
}

export function findCommandTargetMember(link: CommandLink, members: OfficeMember[]): OfficeMember | null {
  const toSess = normalizeSessionId(link.toOrcaSessionId)
  if (toSess) {
    const bySess = members.find(
      (m) => normalizeSessionId(m.orcaSessionId) === toSess || normalizeSessionId(m.sessionId) === toSess
    )
    if (bySess) return bySess
  }
  if (link.toTerminalId) {
    const byTerm = members.find((m) => m.terminalId === link.toTerminalId)
    if (byTerm) return byTerm
  }
  if (link.toMemberId) {
    const byId = members.find((m) => m.id === link.toMemberId)
    if (byId) {
      // Avoid binding a pinned session/terminal link to a different session reusing the workspace seat id.
      const memberSess = normalizeSessionId(byId.orcaSessionId)
      if (toSess && memberSess && memberSess !== toSess) return null
      if (link.toTerminalId && byId.terminalId && byId.terminalId !== link.toTerminalId) return null
      return byId
    }
  }
  return null
}

function findZoneMembers(link: CommandLink, members: OfficeMember[]): OfficeMember[] {
  const targetIsBot = link.targetType === 'bot-zone'
  const zoneKey = (link.toZoneTitle || '').trim().toLowerCase()
  return members.filter((m) => {
    if (link.toWorkspaceId && m.workspaceId === link.toWorkspaceId) return true
    if (!zoneKey) return false
    const memberZone = (m.project || m.workspaceName || '').trim().toLowerCase()
    return m.isBot === targetIsBot && memberZone === zoneKey
  })
}

export function reconcileCommandLinks(
  links: CommandLink[],
  members: OfficeMember[],
  now: number,
  opts?: { forceRevalidate?: boolean }
): { links: CommandLink[]; changed: boolean } {
  if (links.length === 0) return { links, changed: false }
  const forceRevalidate = Boolean(opts?.forceRevalidate)
  const graceMs = forceRevalidate ? COMMAND_LINK_MANUAL_REFRESH_GRACE_MS : COMMAND_LINK_STARTUP_GRACE_MS
  const next: CommandLink[] = []
  let changed = false

  for (const link of links) {
    const age = Math.max(0, now - (link.createdAt || 0))
    const source = findCommandSourceMember(link, members)

    if (link.status === 'failed') {
      if (forceRevalidate || age >= COMMAND_LINK_FAILED_TTL_MS || (members.length > 0 && !source)) {
        changed = true
        continue
      }
      next.push(link)
      continue
    }

    if (!source) {
      const shouldDropMissingSource =
        (members.length > 0 && (Boolean(link.observedActive) || age >= graceMs)) ||
        (members.length === 0 && age >= COMMAND_LINK_STARTUP_GRACE_MS)
      if (shouldDropMissingSource) {
        changed = true
        continue
      }
      next.push(link)
      continue
    }

    let updated: CommandLink = link
    const patch = (fields: Partial<CommandLink>) => {
      if (updated === link) updated = { ...link }
      Object.assign(updated, fields)
      changed = true
    }

    if (source.id !== updated.fromMemberId) {
      patch({ fromMemberId: source.id })
    }

    const target = findCommandTargetMember(updated, members)
    if (target) {
      const targetSess = normalizeSessionId(target.orcaSessionId)
      if (target.id !== updated.toMemberId) {
        patch({ toMemberId: target.id })
      }
      if (!updated.toOrcaSessionId && targetSess) {
        patch({ toOrcaSessionId: targetSess })
      }
      if (!updated.toTerminalId && target.terminalId) {
        patch({ toTerminalId: target.terminalId })
      }

      if (isActiveOfficeState(target.state)) {
        if (!updated.observedActive) {
          patch({ observedActive: true })
        }
        next.push(updated)
        continue
      }

      if (isSettledOfficeState(target.state)) {
        const completedAfterDispatch =
          target.state === 'done' &&
          target.sinceAt != null &&
          target.sinceAt > (updated.createdAt || 0) &&
          (updated.initialTargetSinceAt == null || target.sinceAt > updated.initialTargetSinceAt)
        if (updated.observedActive || completedAfterDispatch || age >= graceMs) {
          changed = true
          continue
        }
      }

      next.push(updated)
      continue
    }

    const hasConcreteTarget = Boolean(
      updated.targetType === 'member' ||
        updated.toMemberId ||
        updated.toOrcaSessionId ||
        updated.toTerminalId
    )
    if (hasConcreteTarget) {
      if (updated.observedActive || age >= graceMs) {
        changed = true
        continue
      }
      next.push(updated)
      continue
    }

    const zoneMembers = findZoneMembers(updated, members)
    const activeZoneMember = zoneMembers.find((m) => isActiveOfficeState(m.state))
    if (activeZoneMember) {
      if (!updated.observedActive) {
        patch({ observedActive: true })
      }
      next.push(updated)
      continue
    }
    if (updated.observedActive || age >= graceMs) {
      changed = true
      continue
    }
    next.push(updated)
  }

  return { links: next, changed }
}

async function loadCommandLinks(orca: OrcaWorkerApi, forceReload = false): Promise<CommandLink[]> {
  if (!forceReload && cachedCommandLinks) return cachedCommandLinks
  if (!orca.host.has('storage.get')) {
    cachedCommandLinks = cachedCommandLinks ?? []
    return cachedCommandLinks
  }
  try {
    const res = await orca.host.call('storage.get', { key: COMMAND_LINKS_STORAGE_KEY })
    const raw = res?.value
    cachedCommandLinks = Array.isArray(raw) ? (raw as unknown as CommandLink[]) : []
  } catch {
    cachedCommandLinks = cachedCommandLinks ?? []
  }
  return cachedCommandLinks
}

async function saveCommandLinks(orca: OrcaWorkerApi, links: CommandLink[]): Promise<void> {
  const trimmed = links.slice(-MAX_COMMAND_LINKS)
  cachedCommandLinks = trimmed
  if (!orca.host.has('storage.set')) return
  try {
    await orca.host.call('storage.set', {
      key: COMMAND_LINKS_STORAGE_KEY,
      value: trimmed as unknown as import('orca/host').JsonValue
    })
  } catch (err) {
    orca.log(`Failed to persist command links: ${String(err)}`)
  }
}

export interface OfficeSnapshot {
  members: OfficeMember[]
  commandLinks: CommandLink[]
  focusedMemberId?: string
  focusedWorkspaceId: string | null
  remoteHosts?: RemoteHostInfo[]
  updatedAt: number
  counts: {
    all: number
    working: number
    needsYou: number
    done: number
    error: number
    idle: number
  }
}

const REMOTE_HOSTS_CACHE_TTL_MS = 5000 // Refresh on the next 6s panel poll.
const MACHINE_KEY = 'pixel-office.enabledHostIds'
let enabledMachines: Set<string> | undefined

async function readMachines(orca: OrcaWorkerApi) {
  if (enabledMachines) return enabledMachines
  try {
    const { value } = await orca.host.call('storage.get', { key: MACHINE_KEY })
    enabledMachines ??= new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [])
    return enabledMachines
  } catch {
    // Fail closed and retry storage on the next request.
    return new Set<string>()
  }
}

async function listMachines() {
  type Machine = { id: string; name: string; kind: string; platform?: string; selector?: string }
  const raw = await runOrca(['host', 'list', '--json'], 6000)
  const machines: Machine[] = JSON.parse(raw).result.hosts
  return {
    hosts: machines.filter(h => h.kind === 'environment' && h.id && h.name)
  }
}

let remoteHostsCache: {
  at: number
  hosts: RemoteHostInfo[]
  members: OfficeMember[]
  botHostById: Map<string, { id: string; name: string }>
} | null = null

function mapRemoteWorkspaceState(status?: string | null): OfficeState {
  const s = (status || '').toLowerCase()
  if (s === 'in-progress' || s === 'working' || s === 'running' || s === 'active') return 'working'
  if (s === 'needs-you' || s === 'blocked' || s === 'waiting') return 'needs-you'
  if (s === 'error' || s === 'failed') return 'error'
  if (s === 'done' || s === 'completed' || s === 'complete') return 'done'
  return 'idle'
}

function remoteBaseName(p?: string | null): string {
  if (!p) return ''
  const parts = p.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] || ''
}

type RemoteTab = { id: string; kind: string; entityId: string; customTitle?: string; agentSessionAgent?: string }
function remoteProjectTabs(hostId: string): Record<string, { tabs?: RemoteTab[]; groups?: { tabIds: string[] }[] }> {
  try {
    const path = join(homedir(), 'Library', 'Application Support', 'orca', 'remote-server-last-seen.json')
    return JSON.parse(readFileSync(path, 'utf8')).servers?.[hostId]?.workspaces ?? {}
  } catch {
    return {}
  }
}

// Keep message fragments out of panel snapshots.
const projectHints = new WeakMap<OfficeMember, string>()
function normalizeHint(text: string) {
  return text.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 18)
}
async function activeRemoteProjectMember(group: OfficeMember[]) {
  if (group.length === 1) return group[0]
  const state = JSON.parse(await runOrca(['computer', 'get-app-state', ...axOptions]))
  const tree: string = state.result?.snapshot?.treeText || ''
  const body = tree.split(/\d+ pop up button (?:聊天设置|Chat settings|チャット設定)/)[1]?.split(/\d+ text entry area/)[0]
  if (!body) return
  const matches = group.filter(m => {
    if (group.filter(other => other.taskTitle === m.taskTitle).length === 1 && body.split('\n').some(line => line.trim().replace(/^\d+ text /, '') === m.taskTitle)) return true
    const hint = projectHints.get(m)
    if (hint && hint.length >= 5) return body.split('\n').some(line => normalizeHint(line.replace(/^.*?(?:text |Text: )/, '')).startsWith(hint.slice(0, 6)))
    const agent = m.agentKind?.toLowerCase()
    return agent && body.toLowerCase().includes(agent) && /开始与|Start a chat|Start chatting/i.test(body)
  })
  return matches.length === 1 ? matches[0] : undefined
}

async function fetchRemoteHostsAndMembers(
  orca: OrcaWorkerApi, force = false
): Promise<{
  hosts: RemoteHostInfo[]
  members: OfficeMember[]
  botHostById: Map<string, { id: string; name: string }>
}> {
  const enabled = await readMachines(orca)
  const empty = { hosts: [], members: [], botHostById: new Map<string, { id: string; name: string }>() }
  if (!enabled.size) return empty
  const now = Date.now()
  if (!force && remoteHostsCache && now - remoteHostsCache.at < REMOTE_HOSTS_CACHE_TTL_MS) {
    return {
      hosts: remoteHostsCache.hosts,
      members: remoteHostsCache.members,
      botHostById: remoteHostsCache.botHostById
    }
  }
  const hosts: RemoteHostInfo[] = []
  const remoteMembers: OfficeMember[] = []
  const botHostById = new Map<string, { id: string; name: string }>()
  try {
    const { hosts: envHosts } = await listMachines()
    if (enabled !== enabledMachines) return empty
    const settled = await Promise.all(
      envHosts.filter(h => enabled.has(h.id)).map(async (h) => {
        const hostInfo: RemoteHostInfo = {
          id: String(h.id),
          name: String(h.name),
          kind: 'environment',
          platform: h.platform || null,
          selector: h.selector || `--environment '${String(h.name)}'`,
          online: false,
          projectCount: 0
        }
        const hostMembers: OfficeMember[] = []
        const hostBotIds: string[] = []
        const [wtRes, botRes, agentRes] = await Promise.allSettled([
          runOrca(['worktree', 'list', '--environment', hostInfo.name, '--json'], 6000),
          runOrca(['bot', 'list', '--environment', hostInfo.name, '--json'], 6000),
          runOrca(['agent', 'list', '--environment', hostInfo.name, '--json'], 6000)
        ])

        // Orca reports the remote bot's folder when the sidebar selection changes.
        const layouts = remoteProjectTabs(hostInfo.id)
        type RemoteAgent = {
          lastAssistantMessage?: string
          orcaSessionId?: string
          paneKey?: string
          terminalId?: string
          agent?: string
          state: Parameters<typeof mapAgentState>[0]
          updatedAt?: number
          title?: string
        }
        const agentsByWorkspace = new Map<string, Map<string, RemoteAgent>>()
        const folders = new Map<string, Set<string>>()
        if (agentRes.status === 'fulfilled') {
          try {
            for (const a of JSON.parse(agentRes.value).result?.agents ?? []) {
              if (!a.worktreeId) continue
              if (a.worktreeId.startsWith('folder:') && a.workspace) {
                const ids = folders.get(a.workspace) ?? new Set<string>()
                ids.add(a.worktreeId)
                folders.set(a.workspace, ids)
              }
              const key = a.orcaSessionId || a.terminalId || a.paneKey
              if (!key) continue
              const agents = agentsByWorkspace.get(a.worktreeId) ?? new Map<string, RemoteAgent>()
              agents.set(key, a)
              agentsByWorkspace.set(a.worktreeId, agents)
            }
          } catch {
            // Keep the island available if the remote agent list is unavailable.
          }
        }

        if (wtRes.status === 'fulfilled') {
          try {
            const wtParsed = JSON.parse(wtRes.value) as {
              ok?: boolean
              result?: {
                worktrees?: Array<{
                  id?: string
                  path?: string
                  branch?: string
                  displayName?: string
                  comment?: string
                  isArchived?: boolean
                  isUnread?: boolean
                  lastActivityAt?: number
                  workspaceStatus?: string
                }>
              }
            }
            if (wtParsed.ok !== false) {
              hostInfo.online = true
              const worktrees = (wtParsed.result?.worktrees ?? []).filter(
                (w) => w && w.id && !w.isArchived
              )
              for (const wt of worktrees) {
                const name = (wt.displayName || remoteBaseName(wt.path) || 'project').trim()
                const branch = wt.branch ? wt.branch.replace(/^refs\/heads\//, '') : null
                const project: OfficeMember = {
                  id: `remote:${hostInfo.id}:${wt.id}`,
                  name,
                  workspaceId: String(wt.id),
                  workspaceName: name,
                  project: name,
                  isBot: false,
                  avatar: null,
                  avatarColor: null,
                  avatarKey: null,
                  isSubagent: false,
                  isWorker: false,
                  parentId: null,
                  parentPaneKey: null,
                  mentionIds: [],
                  nestParentWorkspaceId: null,
                  branch,
                  kind: 'workspace',
                  agentKind: null,
                  terminalId: null,
                  sessionId: null,
                  orcaSessionId: null,
                  state: mapRemoteWorkspaceState(wt.workspaceStatus),
                  rawState: wt.workspaceStatus || 'idle',
                  taskTitle: (wt.comment || '').trim() || branch || name,
                  sinceAt: wt.lastActivityAt || null,
                  unread: Boolean(wt.isUnread),
                  terminalCount: 0,
                  focused: false,
                  hostId: hostInfo.id,
                  hostName: hostInfo.name,
                  isRemote: true
                }
                const agents = agentsByWorkspace.get(project.workspaceId) ?? new Map<string, RemoteAgent>()
                const tabs = new Map((layouts[project.workspaceId]?.tabs ?? [])
                  .filter(t => t.kind === 'agent-session' && t.entityId).map(t => [t.entityId, t]))
                const keys = new Set([...tabs.keys(), ...agents.keys()])
                if (!keys.size) hostMembers.push(project)
                for (const key of keys) {
                  const tab = tabs.get(key)
                  const agent = agents.get(key)
                  const kind = agent?.agent || tab?.agentSessionAgent || ''
                  const label = kind.charAt(0).toUpperCase() + kind.slice(1)
                  const member: OfficeMember = {
                    ...project, id: `${project.id}:${key}`, kind: 'agent', agentKind: kind || null,
                    orcaSessionId: agent?.orcaSessionId || tab?.entityId || null,
                    state: agent ? mapAgentState(agent.state) : 'idle',
                    rawState: agent?.state || 'idle',
                    taskTitle: tab?.customTitle || agent?.title || (label ? label + ' Chat' : name),
                    sinceAt: agent?.updatedAt ?? null, terminalCount: keys.size
                  }
                  projectHints.set(member, normalizeHint(agent?.lastAssistantMessage || ''))
                  hostMembers.push(member)
                }
              }
              hostInfo.projectCount = worktrees.length
            }
          } catch {
            // ignore parse error
          }
        }

        if (botRes.status === 'fulfilled') {
          try {
            const botParsed = JSON.parse(botRes.value) as {
              ok?: boolean
              result?: {
                bots?: Array<{
                  id?: string
                  name?: string
                  agent?: string
                  paused?: boolean
                  specialty?: string | null
                }>
              }
            }
            if (botParsed.ok !== false) {
              hostInfo.online = true
              for (const b of botParsed.result?.bots ?? []) {
                if (!b || !b.id || !b.name) continue
                const bid = String(b.id).toLowerCase()
                hostBotIds.push(bid)
                const ids = folders.get(b.name)
                const remoteFolderId = ids?.size === 1 ? [...ids][0] : undefined
                const bot: OfficeMember = {
                  remoteFolderId,
                  id: `remote-bot:${hostInfo.id}:${bid}`,
                  name: String(b.name),
                  workspaceId: `remote-bot:${hostInfo.id}:${bid}`,
                  workspaceName: String(b.name),
                  project: String(b.name),
                  isBot: true,
                  avatar: null,
                  avatarColor: null,
                  avatarKey: null,
                  isSubagent: false,
                  isWorker: false,
                  parentId: null,
                  parentPaneKey: null,
                  mentionIds: [],
                  nestParentWorkspaceId: null,
                  branch: null,
                  kind: 'agent',
                  agentKind: b.agent || null,
                  terminalId: null,
                  sessionId: null,
                  orcaSessionId: null,
                  state: 'idle',
                  rawState: b.paused ? 'paused' : 'idle',
                  taskTitle: (b.specialty || '').trim() || hostInfo.name,
                  sinceAt: null,
                  unread: false,
                  terminalCount: 0,
                  focused: false,
                  hostId: hostInfo.id,
                  hostName: hostInfo.name,
                  isRemote: true
                }
                const agents = remoteFolderId && agentsByWorkspace.get(remoteFolderId)
                if (!agents || !agents.size) {
                  hostMembers.push(bot)
                  continue
                }
                for (const [key, agent] of agents) {
                  hostMembers.push({
                    ...bot,
                    id: `${bot.id}:${key}`,
                    agentKind: agent.agent || bot.agentKind,
                    orcaSessionId: agent.orcaSessionId || null,
                    state: mapAgentState(agent.state),
                    rawState: agent.state || 'idle',
                    taskTitle: agent.title?.trim() || bot.taskTitle,
                    sinceAt: agent.updatedAt ?? null,
                    terminalCount: agents.size
                  })
                }
              }
            }
          } catch {
            // ignore parse error
          }
        }

        return { hostInfo, hostMembers, hostBotIds }
      })
    )
    for (const { hostInfo, hostMembers, hostBotIds } of settled) {
      hosts.push(hostInfo)
      remoteMembers.push(...hostMembers)
      for (const bid of hostBotIds) {
        botHostById.set(bid, { id: hostInfo.id, name: hostInfo.name })
      }
    }
  } catch {
    // ignore if `orca host list` is unavailable
  }
  if (enabled !== enabledMachines) return empty
  remoteHostsCache = { at: now, hosts, members: remoteMembers, botHostById }
  return { hosts, members: remoteMembers, botHostById }
}

// Track recent error/failure outcomes from agent.status.changed events
const recentOutcomes = new Map<string, { outcome: string; at: number }>()

const BOT_LINK = /\[Bot:\s*([^\]]+)\]\(bot:([0-9a-f-]{36})\)/gi

/** Bot ids from Orca composer chips: `[Bot: 学习系统管家](bot:<uuid>)`. */
export function findMentionedBotIds(text: string): string[] {
  if (!text) return []
  const ids: string[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(BOT_LINK)) {
    const id = (match[2] || '').toLowerCase()
    if (!id || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

/** Match `@Bot Name` the way Orca's composer does: longest name, bounded by a non-name character. */
export function findMentionedNames(text: string, names: string[]): string[] {
  if (!text || names.length === 0) return []
  const sorted = [...names].sort((a, b) => b.length - a.length)
  const hits: string[] = []
  const occupied: Array<[number, number]> = []
  const afterBoundary = /^(?:$|[\s,:;!?)]|\.(?:\s|$))/u
  const lower = text.toLowerCase()
  for (const name of sorted) {
    const needle = `@${name}`.toLowerCase()
    let from = 0
    while (from < text.length) {
      const i = lower.indexOf(needle, from)
      if (i < 0) break
      const beforeOk = i === 0 || !/[\p{L}\p{N}_.@]/u.test(text[i - 1] || '')
      const end = i + needle.length
      const afterOk = afterBoundary.test(text.slice(end))
      const overlaps = occupied.some(([s, e]) => i < e && end > s)
      if (beforeOk && afterOk && !overlaps) {
        hits.push(name)
        occupied.push([i, end])
        break
      }
      from = i + 1
    }
  }
  return hits
}

function mapAgentState(
  state: 'working' | 'blocked' | 'waiting' | 'done',
  outcome?: string
): OfficeState {
  if (outcome === 'failure' || outcome === 'interruption') return 'error'
  if (state === 'working') return 'working'
  if (state === 'blocked' || state === 'waiting') return 'needs-you'
  if (state === 'done') return 'done'
  return 'idle'
}

function mapWorkspaceState(
  state?: 'working' | 'permission' | 'done' | 'active' | 'inactive'
): OfficeState {
  if (state === 'working') return 'working'
  if (state === 'permission') return 'needs-you'
  if (state === 'done') return 'done'
  return 'idle'
}

function nestParentOf(
  ws: { id: string; path: string },
  index: PsTitleIndex,
  workspaces: { id: string; path: string }[]
): string | null {
  const parentWt = index.parentWorktreeByKey.get(ws.id) || index.parentWorktreeByKey.get(ws.path)
  if (!parentWt) return null
  const wsIdByKey = new Map<string, string>()
  for (const row of workspaces) {
    wsIdByKey.set(row.id, row.id)
    if (row.path) wsIdByKey.set(row.path, row.id)
  }
  if (wsIdByKey.has(parentWt)) return wsIdByKey.get(parentWt) || null
  const parentPath = index.pathByWorktreeId.get(parentWt)
  if (parentPath && wsIdByKey.has(parentPath)) return wsIdByKey.get(parentPath) || null
  const sep = parentWt.indexOf('::')
  if (sep >= 0) {
    const path = parentWt.slice(sep + 2)
    if (wsIdByKey.has(path)) return wsIdByKey.get(path) || null
  }
  return null
}

// One workspace keeps one seat id across idle and working. Extra agents keep
// their own id, and a later terminal id must not replace the id they already have.
const seatAliasByWorkspace = new Map<string, string>()
const primarySeatKeyByWorkspace = new Map<string, string>()

function canonicalSeatKey(
  wsId: string,
  ag: { terminalId?: string | null; sessionId?: string | null },
  idx: number,
  orcaSessionId?: string | null,
  usedSeatKeys?: Set<string>
): string {
  const aliases = [
    orcaSessionId ? `orca:${orcaSessionId}` : null,
    ag.sessionId,
    ag.terminalId
  ].filter((v): v is string => Boolean(v))
  const taken = (k: string) => Boolean(usedSeatKeys?.has(k))
  // Agent order can change between snapshots, so only anonymous seats use the index.
  if (aliases.length === 0) {
    let key = `idx:${idx}`
    let n = 1
    while (taken(key)) key = `idx:${idx}:${n++}`
    usedSeatKeys?.add(key)
    return key
  }
  let canon = ''
  for (const alias of aliases) {
    const hit = seatAliasByWorkspace.get(`${wsId}|${alias}`)
    if (hit && !taken(hit)) {
      canon = hit
      break
    }
  }
  if (!canon) {
    canon = aliases.find((a) => !taken(a)) || ''
  }
  if (!canon) {
    let n = 1
    canon = `${aliases[0]}:${idx}`
    while (taken(canon)) canon = `${aliases[0]}:${idx}:${n++}`
  }
  for (const alias of aliases) {
    const existing = seatAliasByWorkspace.get(`${wsId}|${alias}`)
    if (!existing || !taken(existing)) {
      seatAliasByWorkspace.set(`${wsId}|${alias}`, canon)
    }
  }
  usedSeatKeys?.add(canon)
  return canon
}

// Structured project chats have no terminal handle. Match only a unique tab in
// the active Orca window, never a similarly named sidebar entry or chat text.
let focusGeneration = 0
// Remote --focus targets the other Mac. Select the host-qualified row here.
const axOptions = ['--app', 'com.stablyai.orca', '--no-screenshot', '--json']
async function remoteChatView(members: OfficeMember[]) {
  const bot = members[0]
  const [list, state] = await Promise.all([
    runOrca(['bot', 'chats', '--bot', bot.project, '--environment', bot.hostId!, '--json']),
    runOrca(['computer', 'get-app-state', ...axOptions])
  ])
  const tree: string = JSON.parse(state).result?.snapshot?.treeText || ''
  const tabs = [...tree.matchAll(/^\s*(\d+) sortable (.+)$/gm)]
  // Limit comparison to the conversation, excluding sidebar previews and tab titles.
  const body = tree.split(/\d+ container (?:对话|Conversation|会話)\n/)[1] || ''
  const texts = [...body.matchAll(/^\s*\d+ text (.+)$/gm)].map(m => m[1].trim())
  const chats: {id:string; title:string; home:boolean; lastAsked?:string; lastSaid?:string}[] =
    JSON.parse(list).result?.chats ?? []
  return members.map(member => {
    const chat = chats.find(c => c.id === member.orcaSessionId)
    const labels = chat?.home ? ['主聊天', 'Main chat', 'メインチャット'] : [chat?.title]
    const hits = tabs.filter(t => labels.some(label => label && t[2].startsWith(label + ', ')))
    const visible = !!chat && hits.length === 1 && texts.some(text =>
      text === chat.lastAsked?.trim() || (text.length >= 12 && chat.lastSaid?.startsWith(text.slice(0, 32))))
    return { member, index: hits.length === 1 ? hits[0][1] : undefined, visible }
  })
}

async function focusRemoteBot(orca: OrcaWorkerApi, member: OfficeMember, generation: number) {
  const options = ['--app', 'com.stablyai.orca', '--no-screenshot', '--json']
  const current = await orca.host.call('workspace.readContext', {})
  if (!member.remoteFolderId || current?.workspaceId !== member.remoteFolderId) {
    const state = JSON.parse(await runOrca(['computer', 'get-app-state', ...options]))
    const tree: string = state.result?.snapshot?.treeText || ''
    const rows = tree.split(/^[ \t]*\d+ container\s*$/m)
    const matches: string[] = []
    for (const row of rows) {
      const name = row.match(/^\s*(\d+) text (.+)$/m)
      if (name?.[2] !== member.name) continue
      const host = row.match(/^\s*\d+ image (.+)$/m)?.[1]
      if (host === `在 ${member.hostName} 上运行` || host === `Running on ${member.hostName}`) {
        matches.push(name[1])
      }
    }
    if (matches.length !== 1 || generation !== focusGeneration) return false
    const click = await runOrca(['computer', 'click', ...options, '--element-index', matches[0]])
    if (!JSON.parse(click).ok) return false
  }
  if (!member.orcaSessionId) return true
  const [target] = await remoteChatView([member])
  const ctx = await orca.host.call('workspace.readContext', {})
  if (!target.index || ctx?.workspaceId !== member.remoteFolderId || generation !== focusGeneration) return false
  const result = await runOrca(['computer', 'click', ...options, '--element-index', target.index])
  return JSON.parse(result).ok === true
}

async function enterRemoteProject(orca: OrcaWorkerApi, target: OfficeMember, generation: number) {
  const state = JSON.parse(await runOrca(['computer', 'get-app-state', ...axOptions]))
  const tree: string = state.result?.snapshot?.treeText || ''
  const lines = tree.split('\n')
  const rows = lines.filter((line, i) => {
    const label = line.match(/^\s*\d+ container, Text: (.+)$/)?.[1]
    if (!label || !(label === target.workspaceName || label.startsWith(target.workspaceName + ' '))) return false
    return lines.slice(i + 1, i + 4).some(l => l.trim().replace(/^\d+ text /, '') === target.hostName)
  })
  if (rows.length !== 1 || generation !== focusGeneration) return false
  const index = rows[0].trim().split(' ')[0]
  const click = await runOrca(['computer', 'click', ...axOptions, '--element-index', index])
  if (!JSON.parse(click).ok) return false
  for (let i = 0; i < 8 && generation === focusGeneration; i++) {
    const ctx = await orca.host.call('workspace.readContext', {})
    if (ctx?.workspaceId === target.workspaceId) return true
    await new Promise(resolve => setTimeout(resolve, 120))
  }
  return false
}

function remoteTabIndex(target: OfficeMember, peers: OfficeMember[], count: number) {
  const layout = remoteProjectTabs(target.hostId!)[target.workspaceId]
  if (layout?.groups?.length !== 1) return -1
  const same = peers.filter(m => m.hostId === target.hostId && m.workspaceId === target.workspaceId &&
    m.taskTitle === target.taskTitle)
  const ordered = layout.groups[0].tabIds.map(id => layout.tabs?.find(tab => tab.id === id)?.entityId)
    .filter(id => id && same.some(m => m.orcaSessionId === id))
  return ordered.length === count && same.length === count ? ordered.indexOf(target.orcaSessionId ?? '') : -1
}

async function focusChatTab(orca: OrcaWorkerApi, workspaceId: string, title: string, generation: number, remote?: { target: OfficeMember; peers: OfficeMember[] }) {
  const options = ['--app', 'com.stablyai.orca', '--no-screenshot', '--json']
  for (let attempt = 0; attempt < 2; attempt++) {
    if (generation !== focusGeneration) return false
    const state = JSON.parse(await runOrca(['computer', 'get-app-state', ...options, '--query', title]))
    const tree: string = state.result?.snapshot?.treeText || ''
    const matches = [...tree.matchAll(/^\s*(\d+) sortable (.+)$/gm)].filter(([, , label]) =>
      ['关闭选项卡', 'Close tab', 'Close Tab', 'タブを閉じる'].some(close =>
        label === `${title} ${close} ${title}`
      )
    )
    if (!matches.length) continue
    let index = 0
    if (matches.length > 1) {
      if (!remote) return false
      index = remoteTabIndex(remote.target, remote.peers, matches.length)
      if (index < 0) return false
    }
    const context = await orca.host.call('workspace.readContext', {})
    if (generation !== focusGeneration || context?.workspaceId !== workspaceId) return false
    const click = await runOrca(['computer', 'click', ...options, '--element-index', matches[index][1]])
    return JSON.parse(click).ok === true
  }
  return false
}

async function buildSnapshot(orca: OrcaWorkerApi, opts?: { force?: boolean }): Promise<OfficeSnapshot> {
  const force = Boolean(opts?.force)
  let focusedWorkspaceId: string | null = null
  try {
    const ctx = await orca.host.call('workspace.readContext', {})
    focusedWorkspaceId = ctx?.workspaceId ?? null
  } catch {
    // ignore
  }

  const [listResult, psTitles, remoteData] = await Promise.all([
    orca.host.call('workspace.list', { includeStatus: true }),
    fetchWorktreePsTitles(force),
    fetchRemoteHostsAndMembers(orca, force)
  ])
  const workspaces = listResult.workspaces ?? []
  const members: OfficeMember[] = []
  const promptByMemberId = new Map<string, string>()
  const botIdByMemberId = new Map<string, string>()
  const memberByPaneKey = new Map<string, OfficeMember>()
  const memberByOrcaSession = new Map<string, OfficeMember>()
  const now = Date.now()

  // Clean up stale outcomes older than 15 minutes
  for (const [key, val] of recentOutcomes.entries()) {
    if (now - val.at > 15 * 60 * 1000) recentOutcomes.delete(key)
  }

  // Fetch session history titles so non-dispatched sessions show their real conversation title
  const sessionTitleById = new Map<string, string>()
  const sessionTitleByWorkspace = new Map<string, string>()
  if (orca.host.has('agent.listSessions')) {
    try {
      const sessRes = await orca.host.call('agent.listSessions', { limit: 200 })
      for (const s of sessRes.sessions ?? []) {
        const title = (s.title || '').trim()
        if (!title) continue
        if (s.sessionId && !sessionTitleById.has(s.sessionId)) {
          sessionTitleById.set(s.sessionId, title)
        }
        if (s.workspaceId && !sessionTitleByWorkspace.has(s.workspaceId)) {
          sessionTitleByWorkspace.set(s.workspaceId, title)
        }
      }
    } catch {
      // ignore if capability or host method is unavailable
    }
  }

  // Fetch agents for each workspace (in parallel, capped reasonably)
  const targetWorkspaces = workspaces.slice(0, 40)
  const agentResults = await Promise.all(
    targetWorkspaces.map(async (ws) => {
      try {
        const res = await orca.host.call('agents.list', { workspaceId: ws.id })
        return { ws, agents: res.agents ?? [] }
      } catch {
        return { ws, agents: [] }
      }
    })
  )

  for (const { ws, agents } of agentResults) {
    const isFocused = focusedWorkspaceId !== null && ws.id === focusedWorkspaceId
    const rawProject = (ws.project || '').trim()
    const isBot =
      rawProject.toLowerCase() === 'bots' ||
      (typeof ws.path === 'string' && ws.path.includes('/.orca/bots/'))
    const botAv = isBot
      ? readBotAvatar(ws.path)
      : { avatar: null, avatarColor: null, avatarKey: null, botId: null }
    const botName = (ws.name || '').trim() || 'Bot'
    const project = isBot ? botName : rawProject || ws.name
    const visibleAgents: {
      ag: (typeof agents)[number]
      idx: number
      psInfo: PsAgentInfo | undefined
      isSubagent: boolean
      seatKey: string
    }[] = []
    const usedSeatKeys = new Set<string>()
    agents.forEach((ag, idx) => {
      const psInfo =
        (ag.sessionId ? psTitles.bySession.get(ag.sessionId) : undefined) ||
        (ag.terminalId ? psTitles.byPane.get(ag.terminalId) : undefined) ||
        (ag.stateStartedAt ? psTitles.byTime.get(`${ws.id}|t:${ag.stateStartedAt}`) : undefined) ||
        (ws.path && ag.stateStartedAt ? psTitles.byTime.get(`${ws.path}|t:${ag.stateStartedAt}`) : undefined)

      // Filter out internal/unlisted agents (e.g. completed "New messages" orchestration workers)
      if (psInfo && psInfo.listed === false) return

      // A task title means this person is working, not that they are a child agent.
      const isSubagent = Boolean(psInfo?.isSubagent)
      visibleAgents.push({
        ag,
        idx,
        psInfo,
        isSubagent,
        seatKey: canonicalSeatKey(ws.id, ag, idx, psInfo?.orcaSessionId, usedSeatKeys)
      })
    })

    if (visibleAgents.length > 0) {
      let primaryKey = primarySeatKeyByWorkspace.get(ws.id) || ''
      if (!visibleAgents.some((v) => v.seatKey === primaryKey)) {
        const main = visibleAgents.find((v) => !v.isSubagent) || visibleAgents[0]
        primaryKey = main.seatKey
        primarySeatKeyByWorkspace.set(ws.id, primaryKey)
      }
      for (const { ag, idx, psInfo, isSubagent, seatKey } of visibleAgents) {
        const key = ag.terminalId ?? `${ws.id}#${idx}`
        const recent = recentOutcomes.get(key)
        const state = mapAgentState(ag.state, recent?.outcome)
        const rawAg = ag as Record<string, unknown>
        const agTaskTitle = ag.task?.title?.trim() || ''
        const agPsTitle =
          psInfo?.title ||
          psTitles.byKey.get(`${ws.id}|t:${ag.stateStartedAt}`) ||
          (ws.path ? psTitles.byKey.get(`${ws.path}|t:${ag.stateStartedAt}`) : '') ||
          (ag.agent ? psTitles.byKey.get(`${ws.id}|a:${ag.agent}`) : '') ||
          (ws.path && ag.agent ? psTitles.byKey.get(`${ws.path}|a:${ag.agent}`) : '') ||
          ''
        const agSessionTitle = ag.sessionId ? sessionTitleById.get(ag.sessionId) || '' : ''
        const agTitle = ag.title?.trim() || ''
        const agLastAsked = typeof rawAg.lastAsked === 'string' ? rawAg.lastAsked.trim() : ''
        const agCommand = typeof rawAg.command === 'string' ? rawAg.command.trim() : ''
        const agSummary = typeof rawAg.summary === 'string' ? rawAg.summary.trim() : ''
        const label = agTitle || ws.name
        const isRedundant = (s: string) => {
          const low = s.toLowerCase()
          return low === project.toLowerCase() || low === ws.name.toLowerCase()
        }
        const pickDistinct = (...vals: string[]) => vals.find((v) => v && !isRedundant(v)) || ''
        const taskTitle = pickDistinct(
          agTaskTitle,
          agPsTitle,
          agSessionTitle,
          agTitle,
          agLastAsked,
          agCommand,
          agSummary,
          ws.branch || ''
        )

        const member: OfficeMember = {
          id: seatKey === primaryKey ? `ws:${ws.id}` : `agent:${ws.id}:${seatKey}`,
          name: label,
          workspaceId: ws.id,
          workspaceName: ws.name,
          project,
          isBot,
          avatar: botAv.avatar,
          avatarColor: botAv.avatarColor,
          avatarKey: botAv.avatarKey,
          isSubagent,
          isWorker: isSubagent,
          parentId: null,
          parentPaneKey: psInfo?.parentPaneKey ?? null,
          mentionIds: [],
          nestParentWorkspaceId: nestParentOf(ws, psTitles, workspaces),
          branch: ws.branch,
          kind: 'agent',
          agentKind: ag.agent,
          terminalId: ag.terminalId,
          sessionId: ag.sessionId ?? null,
          orcaSessionId: psInfo?.orcaSessionId ?? null,
          state,
          rawState: ag.state,
          taskTitle,
          sinceAt: ag.stateStartedAt || ws.status?.lastActivityAt || null,
          unread: Boolean(ws.status?.unread),
          terminalCount: ws.status?.terminalCount ?? 1,
          focused: isFocused
        }
        members.push(member)
        if (botAv.botId) botIdByMemberId.set(member.id, botAv.botId.toLowerCase())
        if (psInfo?.prompt) promptByMemberId.set(member.id, psInfo.prompt)
        if (psInfo?.paneKey) memberByPaneKey.set(psInfo.paneKey, member)
        if (psInfo?.orcaSessionId) memberByOrcaSession.set(psInfo.orcaSessionId, member)
      }
    } else {
      const state = mapWorkspaceState(ws.status?.state)
      const rawWs = ws as Record<string, unknown>
      const wsSummary =
        (typeof rawWs.lastAsked === 'string' && rawWs.lastAsked.trim()) ||
        (typeof rawWs.summary === 'string' && rawWs.summary.trim()) ||
        (typeof rawWs.title === 'string' && rawWs.title.trim()) ||
        psTitles.byWs.get(ws.id) ||
        (ws.path ? psTitles.byWs.get(ws.path) : '') ||
        sessionTitleByWorkspace.get(ws.id) ||
        ''
      const taskTitle = wsSummary || ws.branch || ws.name

      members.push({
        id: `ws:${ws.id}`,
        name: ws.name,
        workspaceId: ws.id,
        workspaceName: ws.name,
        project,
        isBot,
        avatar: botAv.avatar,
        avatarColor: botAv.avatarColor,
        avatarKey: botAv.avatarKey,
        isSubagent: false,
        isWorker: false,
        parentId: null,
        parentPaneKey: null,
        mentionIds: [],
        nestParentWorkspaceId: nestParentOf(ws, psTitles, workspaces),
        branch: ws.branch,
        kind: 'workspace',
        agentKind: null,
        terminalId: null,
        sessionId: null,
        orcaSessionId: null,
        state,
        rawState: ws.status?.state ?? 'inactive',
        taskTitle,
        sinceAt: ws.status?.lastActivityAt ?? null,
        unread: Boolean(ws.status?.unread),
        terminalCount: ws.status?.terminalCount ?? 0,
        focused: isFocused
      })
      if (botAv.botId) {
        const idle = members[members.length - 1]
        if (idle) botIdByMemberId.set(idle.id, botAv.botId.toLowerCase())
      }
    }
  }

  // Tag local bot members that actually belong to a remote host, and append non-duplicate remote members
  const existingRemoteBotIds = new Set<string>()
  for (const m of members) {
    if (!m.isBot) continue
    const bid = botIdByMemberId.get(m.id)
    if (!bid) continue
    const host = remoteData.botHostById.get(bid)
    if (host) {
      m.isRemote = true
      m.hostId = host.id
      m.hostName = host.name
      existingRemoteBotIds.add(bid)
    }
  }
  for (const rm of remoteData.members) {
    if (rm.isBot && rm.id.startsWith('remote-bot:')) {
      const bid = rm.id.split(':')[2] || ''
      if (bid && existingRemoteBotIds.has(bid)) continue
    }
    const copy = { ...rm }
    members.push(copy)
    if (!rm.isBot) projectHints.set(copy, projectHints.get(rm) || '')
  }

  let focusedMemberId: string | undefined
  // Preserve synthetic member IDs for layout and reverse navigation.
  if (focusedWorkspaceId?.startsWith('folder:') && !members.some(m => m.focused)) {
    const matches = members.filter(m => m.remoteFolderId === focusedWorkspaceId)
    if (matches.length && matches.every(m => m.workspaceId === matches[0].workspaceId)) {
      focusedWorkspaceId = matches[0].workspaceId
      const visible = matches.length === 1 ? matches : (await remoteChatView(matches).catch(() => []))
        .filter(row => row.visible).map(row => row.member)
      if (visible.length === 1) {
        visible[0].focused = true
        focusedMemberId = visible[0].id
      }
    }
  }

  const projects = members.filter(m => m.isRemote && !m.isBot && m.workspaceId === focusedWorkspaceId)
  if (projects.length) {
    const active = await activeRemoteProjectMember(projects).catch(() => undefined)
    if (active) {
      active.focused = true
      focusedMemberId = active.id
    }
  }

  // Resolve parentId for subagents so frontend can inherit the root main agent's color
  const memberByTerminal = new Map<string, OfficeMember>()
  const memberBySession = new Map<string, OfficeMember>()
  for (const m of members) {
    if (m.terminalId) memberByTerminal.set(m.terminalId, m)
    if (m.sessionId) memberBySession.set(m.sessionId, m)
  }
  const findDirectParent = (m: OfficeMember): OfficeMember | undefined => {
    const pKey = m.parentPaneKey
    if (!pKey) return undefined
    const byPane = memberByPaneKey.get(pKey)
    if (byPane && byPane.id !== m.id) return byPane
    const byTerm = memberByTerminal.get(pKey)
    if (byTerm && byTerm.id !== m.id) return byTerm
    const sessMatch = pKey.match(/^structured-agent-session-([^:]+)/)
    if (sessMatch?.[1]) {
      const byOrcaSess = memberByOrcaSession.get(sessMatch[1])
      if (byOrcaSess && byOrcaSess.id !== m.id) return byOrcaSess
      const bySess = memberBySession.get(sessMatch[1])
      if (bySess && bySess.id !== m.id) return bySess
    }
    return undefined
  }
  for (const m of members) {
    if (!m.parentPaneKey) continue
    let cur: OfficeMember | undefined = findDirectParent(m)
    const visited = new Set<string>([m.id])
    let rootParent: OfficeMember | undefined = cur
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id)
      rootParent = cur
      cur = findDirectParent(cur)
    }
    if (rootParent) {
      m.parentId = rootParent.id
    }
  }

  const botByName = new Map<string, OfficeMember>()
  const botByOrcaId = new Map<string, OfficeMember>()
  const preferBot = (prev: OfficeMember | undefined, next: OfficeMember) =>
    !prev || (prev.isWorker && !next.isWorker)
  for (const m of members) {
    if (!m.isBot) continue
    const key = (m.project || m.workspaceName || '').trim().toLowerCase()
    if (key && preferBot(botByName.get(key), m)) botByName.set(key, m)
    const orcaId = botIdByMemberId.get(m.id)
    if (orcaId && preferBot(botByOrcaId.get(orcaId), m)) botByOrcaId.set(orcaId, m)
  }
  const botNames = [...botByName.keys()]
  for (const m of members) {
    const text = `${promptByMemberId.get(m.id) || ''}\n${m.taskTitle || ''}`
    const seen = new Set<string>()
    const link = (bot: OfficeMember | undefined) => {
      if (!bot || bot.id === m.id || seen.has(bot.id)) return
      seen.add(bot.id)
      m.mentionIds.push(bot.id)
    }
    for (const id of findMentionedBotIds(text)) link(botByOrcaId.get(id))
    for (const name of findMentionedNames(text, botNames)) link(botByName.get(name))
  }

  // Sort: needs-you > error > working > done > idle, then by recent activity
  const priority: Record<OfficeState, number> = {
    'needs-you': 0,
    error: 1,
    working: 2,
    done: 3,
    idle: 4
  }
  members.sort((a, b) => {
    const pa = priority[a.state]
    const pb = priority[b.state]
    if (pa !== pb) return pa - pb
    return (b.sinceAt ?? 0) - (a.sinceAt ?? 0)
  })

  const counts = {
    all: members.length,
    working: members.filter((m) => m.state === 'working').length,
    needsYou: members.filter((m) => m.state === 'needs-you').length,
    done: members.filter((m) => m.state === 'done').length,
    error: members.filter((m) => m.state === 'error').length,
    idle: members.filter((m) => m.state === 'idle').length
  }

  const rawCommandLinks = await loadCommandLinks(orca, force)
  const { links: commandLinks, changed: commandLinksChanged } = reconcileCommandLinks(
    rawCommandLinks,
    members,
    now,
    { forceRevalidate: force }
  )
  if (commandLinksChanged) {
    await saveCommandLinks(orca, commandLinks)
  }

  return {
    members,
    commandLinks,
    ...(focusedMemberId ? { focusedMemberId } : {}),
    focusedWorkspaceId,
    remoteHosts: remoteData.hosts,
    updatedAt: now,
    counts
  }
}

const resumableAgentKinds = new Set([
  'claude', 'codebuddy', 'codex', 'qoder', 'qoder-cn', 'qwen-code', 'gemini',
  'antigravity', 'opencode', 'opencode2', 'pi', 'mimo-code', 'droid', 'grok',
  'devin', 'omp', 'prime-agent', 'copilot', 'cursor', 'kimi', 'muse', 'zcode',
  'dsh', 'jcode', 'kiro', 'hermes'
])

export default function activate(orca: OrcaWorkerApi): void {
  orca.log('Pixel Office worker started')

  let pushTimer: ReturnType<typeof setTimeout> | null = null
  const schedulePush = () => {
    if (pushTimer) return
    pushTimer = setTimeout(async () => {
      pushTimer = null
      try {
        const snapshot = await buildSnapshot(orca)
        orca.panels.post('office.snapshot', snapshot as unknown as Record<string, never>)
      } catch (err) {
        orca.log(`Failed to push snapshot: ${String(err)}`)
      }
    }, 250)
  }

  orca.panels.handle('office.listMachines', async () => {
    const [machines, enabled] = await Promise.all([listMachines(), readMachines(orca)])
    return { ...machines, enabledHostIds: [...enabled] } as unknown as Record<string, never>
  })

  orca.panels.handle('office.setMachines', async input => {
    const ids = (input as { enabledHostIds?: unknown })?.enabledHostIds
    if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) return { ok: false }
    await orca.host.call('storage.set', { key: MACHINE_KEY, value: ids })
    enabledMachines = new Set(ids)
    remoteHostsCache = null
    focusGeneration++
    return { ok: true }
  })

  orca.panels.handle('office.getSnapshot', async (input) => {
    const req = (input ?? {}) as { force?: boolean }
    return (await buildSnapshot(orca, { force: Boolean(req.force) })) as unknown as Record<string, never>
  })

  orca.panels.handle('office.getBotAvatar', async (input) => {
    const req = (input ?? {}) as { key?: string }
    const key = typeof req.key === 'string' ? req.key.trim() : ''
    if (!key) return { ok: false, key: '', reason: 'invalid_key' }
    return (await loadCustomAvatar(key)) as unknown as Record<string, never>
  })

  orca.panels.handle('office.focus', async (input) => {
    const req = (input ?? {}) as { workspaceId?: string; terminalId?: string | null; orcaSessionId?: string }
    const generation = ++focusGeneration
    const { memberId, hostId } = req as { memberId?: string; hostId?: string }
    if (hostId && memberId?.startsWith('remote:')) {
      const remote = await fetchRemoteHostsAndMembers(orca)
      const target = remote.members.find(m => m.id === memberId && m.hostId === hostId && !m.isBot)
      if (!target || generation !== focusGeneration) return { ok: false, mode: 'missing' }
      const context = await orca.host.call('workspace.readContext', {})
      if (context?.workspaceId !== target.workspaceId) {
        if (!await enterRemoteProject(orca, target, generation)) return { ok: false, mode: 'remote-project' }
      }
      const ok = target.kind === 'agent'
        ? await focusChatTab(orca, target.workspaceId, target.taskTitle, generation, { target, peers: remote.members })
        : (await orca.host.call('workspace.readContext', {}))?.workspaceId === target.workspaceId
      return { ok, mode: 'remote-project' }
    }
    if (req.workspaceId?.startsWith('remote-bot:')) {
      const snapshot = await fetchRemoteHostsAndMembers(orca)
      const bot = snapshot.members.find(m => m.isRemote && m.isBot && m.workspaceId === req.workspaceId && (!req.orcaSessionId || m.orcaSessionId === req.orcaSessionId))
      return { ok: !!bot && await focusRemoteBot(orca, bot, generation), mode: 'remote-bot' }
    }
    if (req.terminalId && orca.host.has('terminal.focus')) {
      try {
        const res = await orca.host.call('terminal.focus', { terminalId: req.terminalId })
        if (res.focused) return { ok: true, mode: 'terminal' }
      } catch {
        // fallback to workspace.open
      }
    }
    if (req.workspaceId && orca.host.has('workspace.open')) {
      if (req.orcaSessionId) {
        const snapshot = await buildSnapshot(orca)
        const member = snapshot.members.find(m =>
          m.workspaceId === req.workspaceId && m.orcaSessionId === req.orcaSessionId
        )
        if (!member || generation !== focusGeneration) return { ok: false, mode: 'missing' }
        if (member.isBot) {
          const result = await runOrca(['bot', 'chats', 'open', req.orcaSessionId, '--bot', member.project, '--focus', '--json'])
          return { ok: JSON.parse(result).ok === true, mode: 'bot' }
        }
        const info = (await fetchWorktreePsTitles()).bySession.get(req.orcaSessionId)
        await orca.host.call('workspace.open', { workspaceId: req.workspaceId })
        if (!info?.tabTitle || process.platform !== 'darwin') return { ok: false, mode: 'workspace' }
        const ok = await focusChatTab(orca, req.workspaceId, info.tabTitle, generation)
        return { ok, mode: ok ? 'chat' : 'workspace' }
      }
      await orca.host.call('workspace.open', { workspaceId: req.workspaceId })
      return { ok: true, mode: 'workspace' }
    }
    return { ok: false, mode: 'none' }
  })

  orca.panels.handle('office.listBotChats', async (input) => {
    const req = (input ?? {}) as { botName?: string }
    const botName = (req.botName || '').trim()
    if (!botName) return { ok: false, sessions: [], mode: 'unsupported' }
    try {
      const [stdout, openSessionIds] = await Promise.all([
        runOrca(['bot', 'chats', '--bot', botName, '--all', '--json']),
        Promise.resolve().then(listOpenSessionIds).catch(() => new Set<string>())
      ])
      const parsed = JSON.parse(stdout) as {
        result?: {
          chats?: Array<{
            id?: string
            title?: string
            home?: boolean
            closed?: boolean
            lastActivityAt?: number
            lastAsked?: string
          }>
        }
      }
      const sessions = (parsed.result?.chats ?? [])
        .filter((chat) => chat.id)
        .map((chat) => {
          const sessionId = chat.id!
          return {
            sessionId,
            title: chat.title || '',
            home: Boolean(chat.home),
            open: openSessionIds.has(sessionId) || openSessionIds.has(`chat:${sessionId}`),
            closed: Boolean(chat.closed),
            preview: (chat.lastAsked || '').replace(/\s+/g, ' ').trim().slice(0, 80),
            updatedAt: chat.lastActivityAt || 0
          }
        })
        .sort((a, b) => Number(b.home) - Number(a.home) || b.updatedAt - a.updatedAt)
      return { ok: true, sessions, mode: 'list' }
    } catch (err) {
      orca.log(`list bot chats failed: ${String(err)}`)
      return { ok: false, sessions: [], mode: 'error' }
    }
  })

  orca.panels.handle('office.openBotChat', async (input) => {
    const req = (input ?? {}) as { botName?: string; sessionId?: string }
    const botName = (req.botName || '').trim()
    const sessionId = (req.sessionId || '').trim()
    if (!botName || !sessionId) return { ok: false, mode: 'unsupported' }
    try {
      await runOrca(['bot', 'chats', 'open', sessionId, '--bot', botName, '--focus', '--json'])
      return { ok: true, mode: 'opened' }
    } catch (err) {
      orca.log(`open bot chat failed: ${String(err)}`)
      return { ok: false, mode: 'error' }
    }
  })

  orca.panels.handle('office.listProjectSessions', async (input) => {
    const req = (input ?? {}) as { workspaceId?: string }
    const workspaceId = (req.workspaceId || '').trim()
    if (!workspaceId || !orca.host.has('agent.listSessions')) {
      return { ok: false, sessions: [], mode: 'unsupported' }
    }
    try {
      const [res, agentsRes, openSessionIds] = await Promise.all([
        orca.host.call('agent.listSessions', { workspaceId, limit: 30 }),
        orca.host.call('agents.list', { workspaceId }).catch(() => ({ agents: [] })),
        Promise.resolve().then(listOpenSessionIds).catch(() => new Set<string>())
      ])
      const panesBySession = new Map<string, string>()
      for (const agent of agentsRes.agents ?? []) {
        if (agent.sessionId && agent.terminalId) panesBySession.set(agent.sessionId, agent.terminalId)
      }
      const sessions = (res.sessions ?? []).map((session) => ({
        ...session,
        terminalId: panesBySession.get(session.sessionId) ?? null,
        open: Boolean(session.running) || panesBySession.has(session.sessionId) ||
          openSessionIds.has(session.sessionId) || openSessionIds.has(`chat:${session.sessionId}`),
        resumable: resumableAgentKinds.has(session.agent) && orca.host.has('agent.resume')
      }))
      return { ok: true, sessions, mode: 'list' }
    } catch (err) {
      orca.log(`list project sessions failed: ${String(err)}`)
      return { ok: false, sessions: [], mode: 'error' }
    }
  })

  orca.panels.handle('office.openProjectSession', async (input) => {
    const req = (input ?? {}) as { workspaceId?: string; sessionId?: string; agent?: string; terminalId?: string | null }
    const workspaceId = (req.workspaceId || '').trim()
    const sessionId = (req.sessionId || '').trim()
    const agent = (req.agent || '').trim().toLowerCase()
    if (!workspaceId || !sessionId || (!req.terminalId && (!resumableAgentKinds.has(agent) || !orca.host.has('agent.resume')))) {
      return { ok: false, mode: 'unsupported' }
    }
    try {
      let terminalId = req.terminalId || ''
      if (!terminalId) {
        const resumed = await orca.host.call('agent.resume', {
          workspaceId,
          agent: agent as 'claude' | 'codebuddy' | 'codex' | 'qoder' | 'qoder-cn' | 'qwen-code' | 'gemini' | 'antigravity' | 'opencode' | 'opencode2' | 'pi' | 'mimo-code' | 'droid' | 'grok' | 'devin' | 'omp' | 'prime-agent' | 'copilot' | 'cursor' | 'kimi' | 'muse' | 'zcode' | 'dsh' | 'jcode' | 'kiro' | 'hermes',
          sessionId
        })
        terminalId = resumed.terminalId
      }
      if (!terminalId) return { ok: false, mode: 'unavailable' }
      if (!orca.host.has('terminal.focus')) return { ok: false, mode: 'unavailable' }
      const focused = await orca.host.call('terminal.focus', { terminalId })
      if (!focused.focused) return { ok: false, mode: 'not-focused' }
      return { ok: true, mode: req.terminalId ? 'focused' : 'resumed', terminalId }
    } catch (err) {
      orca.log(`open project session failed: ${String(err)}`)
      return { ok: false, mode: 'error' }
    }
  })

  orca.panels.handle('office.listCommandTargets', async () => {
    const [botOut, agentOut, listRes, projRes] = await Promise.all([
      runOrca(['bot', 'list', '--json']).catch(() => ''),
      runOrca(['agent', 'installed', '--json']).catch(() => ''),
      orca.host.call('workspace.list', { includeStatus: true }).catch(() => ({ workspaces: [] })),
      orca.host.has('project.list')
        ? orca.host.call('project.list', {}).catch(() => ({ projects: [] }))
        : Promise.resolve({ projects: [] })
    ])

    let bots: Array<{
      id: string
      name: string
      agent: string | null
      paused: boolean
      chatCount: number
    }> = []
    if (botOut) {
      try {
        const parsed = JSON.parse(botOut) as {
          result?: {
            bots?: Array<{
              id?: string
              name?: string
              agent?: string | null
              paused?: boolean
              chats?: { count?: number }
            }>
          }
        }
        bots = (parsed.result?.bots ?? [])
          .filter((b) => Boolean(b.name))
          .map((b) => ({
            id: b.id || b.name!,
            name: b.name!.trim(),
            agent: b.agent || null,
            paused: Boolean(b.paused),
            chatCount: Number(b.chats?.count ?? 0)
          }))
          .sort((a, b) => a.name.localeCompare(b.name))
      } catch {
        // ignore malformed bot list
      }
    }

    let installedAgents: Array<{ id: string; name: string; default: boolean }> = []
    if (agentOut) {
      try {
        const parsed = JSON.parse(agentOut) as {
          result?: {
            agents?: Array<{ id?: string; name?: string; default?: boolean }>
          }
        }
        installedAgents = (parsed.result?.agents ?? [])
          .filter((a) => Boolean(a.id))
          .map((a) => ({
            id: a.id!,
            name: a.name || a.id!,
            default: Boolean(a.default)
          }))
      } catch {
        // ignore malformed agent list
      }
    }

    const workspaces = listRes.workspaces ?? []
    const firstWsByProjectId = new Map<string, string>()
    const firstWsByProjectName = new Map<string, string>()
    for (const ws of workspaces) {
      const rawProj = (ws.project || '').trim()
      const isBot =
        rawProj.toLowerCase() === 'bots' ||
        (typeof ws.path === 'string' && ws.path.includes('/.orca/bots/'))
      if (isBot) continue
      if (ws.projectId && !firstWsByProjectId.has(ws.projectId)) {
        firstWsByProjectId.set(ws.projectId, ws.id)
      }
      const pName = (rawProj || ws.name || '').trim()
      if (pName && !firstWsByProjectName.has(pName.toLowerCase())) {
        firstWsByProjectName.set(pName.toLowerCase(), ws.id)
      }
    }

    const projectMap = new Map<
      string,
      {
        id: string
        name: string
        hostId: string | null
        defaultWorkspaceId: string | null
      }
    >()
    for (const p of projRes.projects ?? []) {
      const name = (p.name || '').trim()
      if (!name) continue
      const key = name.toLowerCase()
      projectMap.set(key, {
        id: p.id,
        name,
        hostId: p.hostId ?? null,
        defaultWorkspaceId: firstWsByProjectId.get(p.id) ?? firstWsByProjectName.get(key) ?? null
      })
    }
    for (const ws of workspaces) {
      const rawProj = (ws.project || '').trim()
      const isBot =
        rawProj.toLowerCase() === 'bots' ||
        (typeof ws.path === 'string' && ws.path.includes('/.orca/bots/'))
      if (isBot) continue
      const name = (rawProj || ws.name || '').trim()
      if (!name) continue
      const key = name.toLowerCase()
      if (!projectMap.has(key)) {
        projectMap.set(key, {
          id: ws.projectId || ws.id,
          name,
          hostId: ws.hostId ?? null,
          defaultWorkspaceId: ws.id
        })
      }
    }

    const projects = [...projectMap.values()].sort((a, b) => a.name.localeCompare(b.name))
    return { ok: true, bots, projects, installedAgents }
  })

  const agentModelsCache = new Map<
    string,
    {
      at: number
      payload: {
        ok: boolean
        agent: string
        models: Array<{
          id: string
          label: string
          isDefault: boolean
          efforts: Array<{ value: string; label: string }>
          defaultEffort: string | null
        }>
        error?: string
      }
    }
  >()
  const AGENT_MODELS_CACHE_TTL_MS = 5 * 60 * 1000

  orca.panels.handle('office.listAgentModels', async (input) => {
    const req = (input ?? {}) as { agent?: string; refresh?: boolean }
    const agent = (req.agent || '').trim()
    if (!agent) {
      return { ok: false, agent: '', models: [], error: 'Missing agent id' }
    }
    const cached = agentModelsCache.get(agent)
    if (!req.refresh && cached && Date.now() - cached.at < AGENT_MODELS_CACHE_TTL_MS) {
      return cached.payload
    }
    try {
      const out = await runOrca(['agent', 'models', '--agent', agent, '--json'], 15000)
      const parsed = JSON.parse(out) as {
        ok?: boolean
        result?: {
          agent?: string
          error?: string
          models?: Array<{
            id?: string
            label?: string
            isDefault?: boolean
            defaultEffort?: string | null
            efforts?: Array<{ value?: string; label?: string }>
          }>
        }
        error?: string | { message?: string }
      }
      const rawModels = parsed.result?.models ?? []
      const models = rawModels
        .filter((m) => typeof m.id === 'string' && m.id.trim().length > 0)
        .map((m) => ({
          id: m.id!.trim(),
          label: (m.label || m.id!).trim(),
          isDefault: Boolean(m.isDefault),
          efforts: (m.efforts ?? [])
            .filter((e) => typeof e.value === 'string' && e.value.trim().length > 0)
            .map((e) => ({
              value: e.value!.trim(),
              label: (e.label || e.value!).trim()
            })),
          defaultEffort: typeof m.defaultEffort === 'string' && m.defaultEffort.trim() ? m.defaultEffort.trim() : null
        }))
      const errText =
        parsed.result?.error ||
        (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ||
        undefined
      const payload = {
        ok: true,
        agent,
        models,
        ...(errText ? { error: errText } : {})
      }
      agentModelsCache.set(agent, { at: Date.now(), payload })
      return payload
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, agent, models: [], error: msg }
    }
  })

  orca.panels.handle('office.getCommandLinks', async () => {
    const links = await loadCommandLinks(orca)
    return { ok: true, links }
  })

  orca.panels.handle('office.deleteCommandLink', async (input) => {
    const req = (input ?? {}) as { id?: string }
    const id = (req.id || '').trim()
    if (!id) return { ok: false }
    const links = await loadCommandLinks(orca)
    const next = links.filter((l) => l.id !== id)
    await saveCommandLinks(orca, next)
    schedulePush()
    return { ok: true }
  })

  orca.panels.handle('office.dispatchCommand', async (input) => {
    const req = (input ?? {}) as {
      fromMemberId?: string
      targetType?: 'member' | 'bot-zone' | 'project-zone'
      toMemberId?: string | null
      toZoneTitle?: string
      toProjectId?: string | null
      toHostId?: string | null
      toWorkspaceId?: string | null
      subject?: string
      prompt?: string
      agentKind?: string | null
      surface?: 'chat' | 'terminal'
      model?: string | null
      effort?: string | null
    }
    const launchSurface: 'chat' | 'terminal' = req.surface === 'terminal' ? 'terminal' : 'chat'
    const launchModel = (req.model || '').trim() || null
    const launchEffort = launchModel ? ((req.effort || '').trim() || null) : null
    const prompt = (req.prompt || '').trim()
    const targetType = req.targetType
    if (!prompt || !targetType) {
      return { ok: false, error: 'Missing prompt or targetType' }
    }

    const snapshot = await buildSnapshot(orca)
    const from = snapshot.members.find((m) => m.id === req.fromMemberId)
    if (!from) {
      return { ok: false, error: 'Source character not found' }
    }

    const subject = (req.subject || '').trim() || prompt.replace(/\s+/g, ' ').slice(0, 32)
    const fromName = (from.name || '').trim()
    const fromTask = (from.taskTitle || '').trim()
    const fromIsGeneric =
      !fromName ||
      fromName.toLowerCase() === (from.branch || '').trim().toLowerCase() ||
      fromName.toLowerCase() === (from.workspaceName || '').trim().toLowerCase()
    const senderLabel = (fromIsGeneric && fromTask) ? fromTask : (fromName || fromTask || from.workspaceName || from.project || 'Office Agent')
    const senderZone = from.project || from.workspaceName || ''
    const senderHeader = senderZone && senderZone !== senderLabel
      ? `[来自: ${senderLabel} / ${senderZone}]`
      : `[来自: ${senderLabel}]`
    const formattedPrompt = `${senderHeader}\n${prompt}`
    // Orca forbids manually declaring --from for chat sessions (`session_caller_chat_not_declarable`).
    // Only pass --from for terminal handles; chat senders are identified via formattedPrompt header.
    const senderHandle = from.terminalId && !from.terminalId.startsWith('orca_session_id:')
      ? from.terminalId
      : null

    let toMemberId: string | null = null
    let toName = ''
    let toWorkspaceId: string | null = req.toWorkspaceId || null
    let toZoneId = ''
    let toZoneTitle = (req.toZoneTitle || '').trim()
    let toOrcaSessionId: string | null = null
    let toTerminalId: string | null = null
    let initialTargetSinceAt: number | null = null
    let agentUsed: string | null = (req.agentKind || '').trim() || from.agentKind || null
    let status: 'dispatched' | 'failed' = 'dispatched'
    let errorMsg: string | undefined

    const pickChatId = (parsed: unknown): string | null => {
      if (!parsed || typeof parsed !== 'object') return null
      const p = parsed as Record<string, unknown>
      const r = (p.result && typeof p.result === 'object' ? p.result : p) as Record<string, unknown>
      const candidates = [
        r.chatId,
        r.orcaSessionId,
        r.sessionId,
        (r.chat as Record<string, unknown> | undefined)?.id,
        (r.delivery as Record<string, unknown> | undefined)?.chatId
      ]
      for (const c of candidates) {
        if (typeof c === 'string' && c.trim()) return c.trim()
      }
      return null
    }

    const parseLaunchIds = (stdout: string): { orcaSessionId: string | null; terminalId: string | null } => {
      let createdSessionId: string | null = null
      let createdTerminalId: string | null = null
      try {
        const parsed = JSON.parse(stdout) as Record<string, unknown>
        const r = (parsed.result && typeof parsed.result === 'object' ? parsed.result : parsed) as Record<string, unknown>
        const outcome = (r.outcome && typeof r.outcome === 'object' ? r.outcome : {}) as Record<string, unknown>
        const receipt = (r.receipt && typeof r.receipt === 'object' ? r.receipt : {}) as Record<string, unknown>
        const sessCandidate =
          outcome.orcaSessionId ?? outcome.sessionId ?? r.orcaSessionId ?? r.sessionId ?? r.chatId ?? receipt.orcaSessionId
        if (typeof sessCandidate === 'string' && sessCandidate.trim()) {
          createdSessionId = sessCandidate.trim()
        }
        const termCandidate = outcome.terminalId ?? r.terminalId ?? receipt.terminalId
        if (typeof termCandidate === 'string' && termCandidate.trim()) {
          createdTerminalId = termCandidate.trim()
        }
      } catch {
        // ignore JSON parse issues if launch already succeeded
      }
      return { orcaSessionId: createdSessionId, terminalId: createdTerminalId }
    }

    const launchAgentInWorkspace = async (
      wsId: string,
      chosenAgent: string,
      surface: 'chat' | 'terminal',
      model: string | null = null,
      effort: string | null = null
    ): Promise<{ orcaSessionId: string | null; terminalId: string | null }> => {
      const listRes = await orca.host.call('workspace.list', { includeStatus: true }).catch(() => ({ workspaces: [] }))
      const ws = (listRes.workspaces ?? []).find((w) => w.id === wsId)
      if (ws?.path) {
        const args = [
          'agent', 'launch',
          '--agent', chosenAgent,
          '--worktree', `path:${ws.path}`,
          '--prompt', formattedPrompt,
          '--surface', surface
        ]
        if (model) {
          args.push('--model', model)
          if (effort) args.push('--effort', effort)
        }
        args.push('--json')
        const stdout = await runOrca(args, 20000)
        return parseLaunchIds(stdout)
      }
      if (orca.host.has('agent.launch')) {
        const launched = await orca.host.call('agent.launch', {
          workspaceId: wsId,
          agent: chosenAgent,
          prompt: formattedPrompt
        })
        return { orcaSessionId: null, terminalId: launched.terminalId || null }
      }
      throw new Error('Cannot resolve workspace path to launch agent')
    }

    // Note: `orca orchestration send` requires a live calling terminal (`no_active_sender_terminal`)
    // and forbids declaring a chat session as --from (`session_caller_chat_not_declarable`).
    // From a plugin worker, use `orca agent send` for existing chats and `orca agent launch`
    // for spawning a new Bot character.
    const launchNewBotChat = async (
      botName: string,
      surface: 'chat' | 'terminal',
      model: string | null = null,
      effort: string | null = null
    ): Promise<{ orcaSessionId: string | null; terminalId: string | null; workspaceId: string | null; agent: string }> => {
      const [listRes, botOut] = await Promise.all([
        orca.host.call('workspace.list', { includeStatus: true }).catch(() => ({ workspaces: [] })),
        runOrca(['bot', 'list', '--json']).catch(() => '')
      ])
      const lower = botName.trim().toLowerCase()
      const botWs = (listRes.workspaces ?? []).find((ws) => {
        const rawProj = (ws.project || '').trim().toLowerCase()
        const isBotWs =
          rawProj === 'bots' ||
          (typeof ws.path === 'string' && ws.path.includes('/.orca/bots/'))
        return isBotWs && (ws.name || '').trim().toLowerCase() === lower
      })
      let botAgent = ''
      if (botOut) {
        try {
          const parsed = JSON.parse(botOut) as {
            result?: { bots?: Array<{ name?: string; agent?: string | null }> }
          }
          const hit = (parsed.result?.bots ?? []).find(
            (b) => (b.name || '').trim().toLowerCase() === lower
          )
          if (hit?.agent) botAgent = hit.agent.trim()
        } catch {
          // ignore
        }
      }
      const chosenAgent = agentUsed || botAgent || 'antigravity'
      if (!botWs?.path) {
        throw new Error(`Cannot find workspace path for Bot "${botName}"`)
      }
      const args = [
        'agent', 'launch',
        '--agent', chosenAgent,
        '--worktree', `path:${botWs.path}`,
        '--prompt', formattedPrompt,
        '--surface', surface
      ]
      if (model) {
        args.push('--model', model)
        if (effort) args.push('--effort', effort)
      }
      args.push('--json')
      const stdout = await runOrca(args, 20000)
      const ids = parseLaunchIds(stdout)
      return {
        orcaSessionId: ids.orcaSessionId,
        terminalId: ids.terminalId,
        workspaceId: botWs.id,
        agent: chosenAgent
      }
    }

    try {
      if (targetType === 'member') {
        const target = snapshot.members.find((m) => m.id === req.toMemberId)
        if (!target) throw new Error('Target character not found')
        if (target.id === from.id) throw new Error('Cannot command self')

        toMemberId = target.id
        toName = target.name || target.workspaceName
        toWorkspaceId = target.workspaceId
        toZoneTitle = target.project || target.workspaceName
        toZoneId = target.isBot ? `bot:${toZoneTitle}` : `proj:${toZoneTitle}`
        toOrcaSessionId = target.orcaSessionId
        toTerminalId = target.terminalId
        initialTargetSinceAt = target.sinceAt ?? null

        if (target.isBot && target.orcaSessionId) {
          await runOrca(
            ['agent', 'send', `orca_session_id:${target.orcaSessionId}`, formattedPrompt, '--json'],
            15000
          )
        } else if (target.terminalId && orca.host.has('terminal.sendText')) {
          await orca.host.call('terminal.sendText', {
            terminalId: target.terminalId,
            text: formattedPrompt,
            enter: true
          })
        } else if (target.orcaSessionId) {
          await runOrca(['agent', 'send', `orca_session_id:${target.orcaSessionId}`, formattedPrompt, '--json'], 15000)
        } else if (target.kind === 'workspace') {
          if (!agentUsed) throw new Error('No agent selected for launching in idle workspace')
          const launched = await launchAgentInWorkspace(
            target.workspaceId,
            agentUsed,
            launchSurface,
            launchModel,
            launchEffort
          )
          toOrcaSessionId = launched.orcaSessionId
          toTerminalId = launched.terminalId
        } else if (target.isBot) {
          const launched = await launchNewBotChat(target.project, launchSurface, launchModel, launchEffort)
          toOrcaSessionId = launched.orcaSessionId
          toTerminalId = launched.terminalId
          toWorkspaceId = launched.workspaceId
          agentUsed = launched.agent
        } else {
          throw new Error('Target has no active terminal, chat session, or launch capability')
        }
      } else if (targetType === 'bot-zone') {
        const botName = toZoneTitle
        if (!botName) throw new Error('Target Bot name is required')
        toZoneId = `bot:${botName}`
        toName = subject || botName
        const launched = await launchNewBotChat(botName, launchSurface, launchModel, launchEffort)
        toOrcaSessionId = launched.orcaSessionId
        toTerminalId = launched.terminalId
        toWorkspaceId = launched.workspaceId
        agentUsed = launched.agent
      } else if (targetType === 'project-zone') {
        const projName = toZoneTitle
        if (!projName) throw new Error('Target project name is required')
        toZoneId = `proj:${projName}`
        toName = subject || projName
        if (!agentUsed) throw new Error('Please choose an agent to spawn in this project')

        let wsId = toWorkspaceId
        if (!wsId) {
          const matchMember = snapshot.members.find(
            (m) => !m.isBot && (m.project || '').trim().toLowerCase() === projName.toLowerCase()
          )
          wsId = matchMember?.workspaceId || null
        }

        if (wsId) {
          const launched = await launchAgentInWorkspace(
            wsId,
            agentUsed,
            launchSurface,
            launchModel,
            launchEffort
          )
          toWorkspaceId = wsId
          toOrcaSessionId = launched.orcaSessionId
          toTerminalId = launched.terminalId
        } else if (req.toProjectId && orca.host.has('workspace.create')) {
          const created = await orca.host.call('workspace.create', {
            projectId: req.toProjectId,
            ...(req.toHostId ? { hostId: req.toHostId } : {}),
            open: false
          })
          toWorkspaceId = created.workspaceId
          const launched = await launchAgentInWorkspace(
            created.workspaceId,
            agentUsed,
            launchSurface,
            launchModel,
            launchEffort
          )
          toOrcaSessionId = launched.orcaSessionId
          toTerminalId = launched.terminalId || created.terminalId || null
        } else {
          throw new Error('Cannot find a workspace or project ID to spawn an agent')
        }
      }
    } catch (err) {
      status = 'failed'
      errorMsg = err instanceof Error ? err.message : String(err)
      orca.log(`dispatch command failed: ${errorMsg}`)
    }

    const link: CommandLink = {
      id: `cmd:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
      fromMemberId: from.id,
      fromName: senderLabel,
      fromWorkspaceId: from.workspaceId,
      fromOrcaSessionId: normalizeSessionId(from.orcaSessionId),
      fromTerminalId: from.terminalId,
      targetType,
      toMemberId,
      toName: toName || toZoneTitle,
      toWorkspaceId,
      toZoneId,
      toZoneTitle,
      toOrcaSessionId: normalizeSessionId(toOrcaSessionId),
      toTerminalId,
      subject,
      prompt,
      agentKind: agentUsed,
      status,
      ...(errorMsg ? { error: errorMsg } : {}),
      createdAt: Date.now(),
      initialTargetSinceAt,
      observedActive: false
    }

    const links = await loadCommandLinks(orca)
    links.push(link)
    await saveCommandLinks(orca, links)
    schedulePush()

    if (status === 'failed') {
      return { ok: false, error: errorMsg || 'Dispatch failed', link }
    }
    return { ok: true, link }
  })

  orca.events.on('agent.status.changed', (ev) => {
    if (ev.terminalId && (ev.state === 'working' || ev.mainAgent?.state === 'working')) {
      recentOutcomes.delete(ev.terminalId)
    } else if (ev.terminalId && ev.mainAgent?.outcome) {
      recentOutcomes.set(ev.terminalId, {
        outcome: ev.mainAgent.outcome,
        at: Date.now()
      })
    }
    schedulePush()
  })

  orca.events.on('workspace.created', () => schedulePush())
  orca.events.on('workspace.removed', () => schedulePush())
  orca.events.on('workspace.changed', () => schedulePush())
}
