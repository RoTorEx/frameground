import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  Background,
  Controls,
  type NodeChange,
  type Node,
  type OnMoveEnd,
  type OnNodeDrag,
  type Rect,
  type Viewport,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { HtmlFrameNode } from '../shapes/HtmlFrameNode'
import { useCanvasEdits } from '../hooks/useCanvasEdits'
import { useTokenSync } from '../hooks/useTokenSync'
import { useDesignDoc } from '../hooks/useDesignDoc'
import { useSuggestions } from '../hooks/useSuggestions'
import { TokensSyncContext } from '../context/TokensSyncContext'
import { FrameEditContext } from '../context/FrameEditContext'
import { TabsContext } from '../context/TabsContext'
import { TabBar } from '../components/TabBar'
import { ProjectEventsProvider } from '../lib/ProjectEventsProvider'
import { TokensPanel } from '../components/TokensPanel'
import { ChatDock } from '../components/ChatDock'
import { SettingsPanel } from '../components/SettingsPanel'
import { HelperLines } from '../components/HelperLines'
import { createTab, deleteTab, dismissSuggestion, renameTab } from '../lib/api'
import type { TabEntry } from '../lib/manifest'
import { frameTabId, resolveActiveTab } from '../../shared/tabs.ts'
import type { CanvasEdit } from '../../shared/canvasEdits.ts'
import { editFocus, tabAtPoint, withTabVisibility } from '../lib/tabFocus'
import { readViewport, writeViewport } from '../lib/viewportStore'
import type { HtmlFrameData } from '../shapes/HtmlFrameShape'
import { getHelperLines } from '../lib/helperLines'
import { useSettings } from '../hooks/useSettings'
import type { LayoutChange } from '../../shared/canvasEdits.ts'

const nodeTypes = { 'html-frame': HtmlFrameNode }

// Bounds from each frame's stored position and size. Frames that were just
// shown aren't measured yet, so React Flow's own fitView would skip them.
function frameBounds(nodes: Node[]): Rect | null {
  if (nodes.length === 0) return null
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
  for (const n of nodes) {
    const w = Number(n.width ?? n.style?.width ?? 0)
    const h = Number(n.height ?? n.style?.height ?? 0)
    x1 = Math.min(x1, n.position.x)
    y1 = Math.min(y1, n.position.y)
    x2 = Math.max(x2, n.position.x + w)
    y2 = Math.max(y2, n.position.y + h)
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

function toKebab(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

function pathToCssVar(path: string[]): string {
  return '--' + path.map(toKebab).join('-')
}

function buildOverridesCss(overrides: Map<string, string>): string {
  if (overrides.size === 0) return ''
  const families: string[] = []
  const decls: string[] = []
  for (const [key, value] of overrides) {
    decls.push(`  ${pathToCssVar(key.split('.'))}: ${value};`)
    if (key.split('.').pop() === 'fontFamily' && !value.startsWith('var(')) {
      families.push(value)
    }
  }
  const imports = families
    .map(f => `@import url('https://fonts.googleapis.com/css2?family=${f.replace(/\s+/g, '+')}:wght@200;300;400;500;600;700&display=swap');`)
    .join('\n')
  const root = `:root {\n${decls.join('\n')}\n}\n`
  return imports ? `${imports}\n${root}` : root
}

function CanvasInner({ projectId }: { projectId: string }) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab')
  const requestedTabRef = useRef(requestedTab)
  useLayoutEffect(() => { requestedTabRef.current = requestedTab }, [requestedTab])
  const getRequestedTab = useCallback(() => requestedTabRef.current, [])
  const { getNode, getNodes, getViewport, setViewport, fitView, fitBounds } = useReactFlow()

  // Tabs: each tab is its own page of the canvas, with its own remembered viewport.
  const viewports = useRef(new Map<string | null, Viewport>())
  const shownTab = useRef<string | null | undefined>(undefined)
  const pendingFocus = useRef<string | null>(null)
  const tabsRef = useRef<TabEntry[]>([])
  const activeTabRef = useRef<string | null>(null)

  const selectTab = useCallback((tabId: string) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      next.set('tab', tabId)
      return next
    }, { replace: true })
  }, [setSearchParams])

  // Undo and redo show what they changed: an edit on another tab opens it.
  const handleHistoryApplied = useCallback((applied: CanvasEdit) => {
    const focus = editFocus(applied)
    if (!focus || tabsRef.current.length === 0) return
    const tab = focus.tab !== undefined
      ? frameTabId(tabsRef.current, { tab: focus.tab ?? undefined })
      : ((getNode(focus.frameId)?.data as HtmlFrameData | undefined)?.tab ?? null)
    if (tab === null || tab === activeTabRef.current) return
    pendingFocus.current = focus.frameId
    selectTab(tab)
  }, [getNode, selectTab])

  const {
    loading, edit, undo, redo, canUndo, canRedo, error, setLayoutInteraction, tabs, refresh,
  } = useCanvasEdits(projectId, setNodes, getRequestedTab, handleHistoryApplied)
  const activeTab = resolveActiveTab(tabs, requestedTab)
  useLayoutEffect(() => {
    tabsRef.current = tabs
    activeTabRef.current = activeTab
  }, [tabs, activeTab])
  const { tokensCss } = useTokenSync(projectId)
  const { design } = useDesignDoc(projectId)
  const { suggestions } = useSuggestions(projectId)

  const [panelOpen, setPanelOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [overrides, setOverrides] = useState<Map<string, string>>(new Map())
  const [helperLines, setHelperLines] = useState<{ horizontal?: number; vertical?: number }>({})

  const settings = useSettings(projectId)
  const { snap: snapEnabled, snapPx, fitDurationMs } = settings.global.canvas

  // Shows the active tab once the frames have loaded, and again on every tab
  // switch: at the viewport the tab was left at (also across reloads), or
  // fitted to its frames.
  useEffect(() => {
    if (loading) return
    const previous = shownTab.current
    if (previous === activeTab) return
    shownTab.current = activeTab
    setNodes(nds => nds.map(n => {
      const hidden = activeTab !== null && (n.data as HtmlFrameData).tab !== activeTab
      return withTabVisibility(n, hidden)
    }))
    if (previous !== undefined) {
      const left = getViewport()
      viewports.current.set(previous, left)
      writeViewport(projectId, previous, left)
    }
    const focus = pendingFocus.current
    pendingFocus.current = null
    const saved = viewports.current.get(activeTab) ?? readViewport(projectId, activeTab)
    const shown = getNodes().filter(n => activeTab === null || (n.data as HtmlFrameData).tab === activeTab)
    const bounds = frameBounds(focus ? shown.filter(n => n.id === focus) : shown)
    if (focus && bounds) {
      fitBounds(bounds, { padding: 0.1, duration: fitDurationMs })
    } else if (saved) {
      setViewport(saved)
    } else if (bounds) {
      fitBounds(bounds, { padding: 0.1 })
    }
  }, [loading, activeTab, projectId, setNodes, getNodes, getViewport, setViewport, fitBounds, fitDurationMs])

  const handleMoveEnd = useCallback<OnMoveEnd>((_, viewport) => {
    if (shownTab.current === undefined) return
    viewports.current.set(shownTab.current, viewport)
    writeViewport(projectId, shownTab.current, viewport)
  }, [projectId])

  const tabCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const node of nodes) {
      const tab = (node.data as HtmlFrameData).tab
      if (tab !== null) counts.set(tab, (counts.get(tab) ?? 0) + 1)
    }
    return counts
  }, [nodes])

  const handleAddTab = useCallback(async () => {
    const name = prompt('Tab name:')
    if (!name?.trim()) return
    try {
      const { tab } = await createTab(projectId, name)
      // Select the tab once it has loaded; selecting an unknown tab shows the first one.
      await refresh()
      selectTab(tab.id)
    } catch (e) {
      alert(`Could not add the tab. ${(e as Error).message}`)
    }
  }, [projectId, refresh, selectTab])

  const handleRenameTab = useCallback(async (tab: TabEntry) => {
    const name = prompt('Tab name:', tab.name)
    if (name === null || !name.trim() || name === tab.name) return
    try {
      await renameTab(projectId, tab.id, name)
      refresh()
    } catch (e) {
      alert(`Could not rename the tab. ${(e as Error).message}`)
    }
  }, [projectId, refresh])

  const handleDeleteTab = useCallback(async (tab: TabEntry) => {
    if (!confirm(`Delete the empty tab "${tab.name}"?`)) return
    try {
      await deleteTab(projectId, tab.id)
      const index = tabs.findIndex(t => t.id === tab.id)
      const neighbour = tabs[index - 1] ?? tabs[index + 1]
      if (neighbour) selectTab(neighbour.id)
      refresh()
    } catch (e) {
      alert(`Could not delete the tab. ${(e as Error).message}`)
    }
  }, [projectId, refresh, tabs, selectTab])

  // After a move the frame leaves the canvas, so say where it went.
  const [notice, setNotice] = useState<{ text: string; tab: string; frameId: string } | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(timer)
  }, [notice])

  const moveFrames = useCallback((frameIds: string[], tabId: string) => {
    if (frameIds.length === 0) return
    for (const id of frameIds) edit({ type: 'move', id, tab: tabId })
    const tabName = tabsRef.current.find(tab => tab.id === tabId)?.name ?? tabId
    const first = frameIds[0]
    const name = (getNode(first)?.data as HtmlFrameData | undefined)?.name ?? first
    setNotice({
      text: frameIds.length === 1 ? `Moved “${name}” to ${tabName}` : `Moved ${frameIds.length} frames to ${tabName}`,
      tab: tabId,
      frameId: first,
    })
  }, [edit, getNode])

  const moveFrame = useCallback((frameId: string, tabId: string) => moveFrames([frameId], tabId), [moveFrames])

  const goToNotice = useCallback(() => {
    if (!notice) return
    pendingFocus.current = notice.frameId
    selectTab(notice.tab)
    setNotice(null)
  }, [notice, selectTab])

  // Drag a frame onto another tab in the tab bar to move it there. It keeps
  // the position it had before the drag.
  const dropTabRef = useRef<string | null>(null)
  const [dropTab, setDropTab] = useState<string | null>(null)

  const handleNodeDrag = useCallback<OnNodeDrag>((event) => {
    const tab = tabsRef.current.length > 1 ? tabAtPoint(event.clientX, event.clientY) : null
    const target = tab !== null && tab !== activeTabRef.current ? tab : null
    if (target === dropTabRef.current) return
    dropTabRef.current = target
    setDropTab(target)
  }, [])

  const dragStart = useRef(new Map<string, { x: number; y: number }>())
  const handleNodeDragStart = useCallback<OnNodeDrag>((_, __, dragged) => {
    dragStart.current = new Map(dragged.map(n => [n.id, { ...n.position }]))
  }, [])

  // React Flow reports the final positions before calling this.
  const handleNodeDragStop = useCallback<OnNodeDrag>((_, __, dragged) => {
    const target = dropTabRef.current
    dropTabRef.current = null
    setDropTab(null)
    if (target) moveFrames(dragged.map(n => n.id), target)
  }, [moveFrames])

  const tabsValue = useMemo(() => ({ tabs, moveFrame }), [tabs, moveFrame])

  const overridesCss = useMemo(() => buildOverridesCss(overrides), [overrides])
  const tokensSyncValue = useMemo(() => ({ tokensCss, overridesCss }), [tokensCss, overridesCss])

  const setOverride = useCallback((path: string[], value: string | null) => {
    setOverrides(prev => {
      const next = new Map(prev)
      const key = path.join('.')
      if (value === null) next.delete(key)
      else next.set(key, value)
      return next
    })
  }, [])

  const applyVariant = useCallback((tokens: Record<string, unknown>) => {
    setOverrides(prev => {
      const next = new Map(prev)
      const visit = (val: unknown, path: string[]) => {
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          for (const k of Object.keys(val as Record<string, unknown>)) {
            visit((val as Record<string, unknown>)[k], [...path, k])
          }
        } else if (typeof val === 'string' || typeof val === 'number') {
          next.set(path.join('.'), String(val))
        }
      }
      visit(tokens, [])
      return next
    })
  }, [])

  const handleDismissSuggestion = useCallback((id: string) => {
    dismissSuggestion(projectId, id).catch(() => {})
  }, [projectId])

  const resetOverrides = useCallback(() => setOverrides(new Map()), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target
      if (target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable)) return
      if (e.defaultPrevented || e.isComposing || e.altKey) return
      if (e.metaKey || e.ctrlKey) {
        if (e.key.toLowerCase() === 'z' || e.code === 'KeyZ') {
          e.preventDefault()
          if (e.shiftKey) redo()
          else undo()
        }
        return
      }
      if (e.key === 't' || e.key === 'T') {
        e.preventDefault()
        setPanelOpen(o => !o)
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault()
        setChatOpen(o => !o)
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault()
        setSettingsOpen(o => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  const jumpToFrame = useCallback((frameId: string) => {
    const tab = (getNode(frameId)?.data as HtmlFrameData | undefined)?.tab ?? null
    if (tab !== null && tab !== activeTab) {
      pendingFocus.current = frameId
      selectTab(tab)
      return
    }
    fitView({ nodes: [{ id: frameId }], duration: fitDurationMs, maxZoom: 1.2 })
  }, [getNode, fitView, fitDurationMs, activeTab, selectTab])

  const frameIds = useMemo(() => nodes.map(n => n.id), [nodes])

  const wrappedOnNodesChange = useCallback((changes: NodeChange[]) => {
    let nextLines: { horizontal?: number; vertical?: number } | null = null
    const layout: LayoutChange[] = []
    for (const change of changes) {
      if (change.type === 'dimensions' && change.resizing !== undefined) {
        setLayoutInteraction(change.id, change.resizing)
      }
      if (change.type !== 'position' || !change.position) continue
      if (change.dragging) {
        setLayoutInteraction(change.id, true)
        if (snapEnabled) {
          const zoom = getViewport().zoom
          const lines = getHelperLines(change, getNodes().filter(n => !n.hidden), snapPx / zoom)
          if (lines.snapPosition.x !== undefined) change.position.x = lines.snapPosition.x
          if (lines.snapPosition.y !== undefined) change.position.y = lines.snapPosition.y
          nextLines = { horizontal: lines.horizontal, vertical: lines.vertical }
        } else {
          nextLines = {}
        }
      } else if (change.dragging === false) {
        setLayoutInteraction(change.id, false)
        nextLines = {}
        const start = dragStart.current.get(change.id)
        if (dropTabRef.current !== null && start) {
          // Dropped on a tab: put the frame back where it started; it moves to that tab instead.
          change.position = { ...start }
          continue
        }
        layout.push({ id: change.id, patch: { x: change.position.x, y: change.position.y } })
      }
    }
    if (nextLines !== null) setHelperLines(nextLines)
    onNodesChange(changes)
    if (layout.length > 0) edit({ type: 'layout', changes: layout })
  }, [onNodesChange, edit, setLayoutInteraction, getNodes, getViewport, snapEnabled, snapPx])

  const handleBeforeDelete = useCallback(async ({ nodes: deleted }: { nodes: Node[] }) => {
    // Frames on other tabs are hidden; never delete what isn't on screen.
    const confirmed = deleted.filter(node => !node.hidden &&
      confirm(`Delete frame "${(node.data as { name?: string }).name ?? node.id}"?`)
    )
    for (const node of confirmed) {
      edit({ type: 'delete', id: node.id })
    }
    return false
  }, [edit])

  return (
    <FrameEditContext.Provider value={edit}>
    <TabsContext.Provider value={tabsValue}>
    <TokensSyncContext.Provider value={tokensSyncValue}>
    <div style={{ position: 'fixed', inset: 0, display: 'flex' }}>
      <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <div
          style={{
            position: 'absolute',
            top: 12,
            left: 12,
            zIndex: 10,
            background: 'rgba(255,255,255,0.9)',
            padding: '6px 12px',
            borderRadius: 6,
            boxShadow: '0 1px 4px rgba(0,0,0,0.1)',
            fontSize: 13,
            fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif',
          }}
        >
          <Link to="/" style={{ color: '#666', textDecoration: 'none' }}>← Projects</Link>
          <span style={{ margin: '0 8px', color: '#ccc' }}>/</span>
          <span style={{ fontWeight: 600 }}>{projectId}</span>
        </div>
        <TabBar
          tabs={tabs}
          activeTab={activeTab}
          counts={tabCounts}
          onSelect={selectTab}
          onAdd={handleAddTab}
          onRename={handleRenameTab}
          onDelete={handleDeleteTab}
          dropTarget={dropTab}
        />
        {notice && (
          <div role="status" style={noticeStyle}>
            <span>{notice.text}</span>
            <button type="button" onClick={goToNotice} style={noticeButtonStyle}>Go to tab</button>
            <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)} style={noticeButtonStyle}>×</button>
          </div>
        )}
        <div
          style={{
            position: 'absolute',
            top: 12,
            right: 12,
            zIndex: 10,
            display: 'flex',
            gap: 8,
            alignItems: 'center',
          }}
        >
          {loading && <span style={{ fontSize: 13, color: '#666' }}>Loading…</span>}
          {error && <span role="alert" style={historyErrorStyle}>{error}</span>}
          <div role="group" aria-label="Edit history" style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              aria-label="Undo"
              aria-keyshortcuts="Control+Z Meta+Z"
              title="Undo (⌘Z / Ctrl+Z)"
              onClick={undo}
              disabled={!canUndo}
              style={{ ...historyButtonStyle, opacity: canUndo ? 1 : 0.45 }}
            >
              ↶
            </button>
            <button
              type="button"
              aria-label="Redo"
              aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
              title="Redo (⌘⇧Z / Ctrl+Shift+Z)"
              onClick={redo}
              disabled={!canRedo}
              style={{ ...historyButtonStyle, opacity: canRedo ? 1 : 0.45 }}
            >
              ↷
            </button>
          </div>
          {!chatOpen && (
            <button
              onClick={() => setChatOpen(true)}
              title="Chat (C)"
              style={toolbarBtnStyle}
            >
              Chat
            </button>
          )}
          {!panelOpen && (
            <button
              onClick={() => setPanelOpen(true)}
              title="Tokens (T)"
              style={toolbarBtnStyle}
            >
              Tokens
            </button>
          )}
          {!settingsOpen && (
            <button
              onClick={() => setSettingsOpen(true)}
              title="Settings (S)"
              style={toolbarBtnStyle}
            >
              Settings
            </button>
          )}
        </div>
        <ReactFlow
          nodes={nodes}
          edges={[]}
          onNodesChange={wrappedOnNodesChange}
          onBeforeDelete={handleBeforeDelete}
          nodeTypes={nodeTypes}
          nodesConnectable={false}
          onMoveEnd={handleMoveEnd}
          onNodeDragStart={handleNodeDragStart}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          minZoom={0.1}
          maxZoom={4}
          onNodeDoubleClick={(_, node) => {
            setNodes(nds => nds.map(n =>
              n.id === node.id ? { ...n, data: { ...n.data, editMode: true } } : n
            ))
          }}
          onPaneClick={() => {
            setNodes(nds => nds.map(n =>
              n.data.editMode ? { ...n, data: { ...n.data, editMode: false } } : n
            ))
          }}
        >
          <Background />
          <Controls />
          <HelperLines horizontal={helperLines.horizontal} vertical={helperLines.vertical} />
        </ReactFlow>
      </div>
      {panelOpen && (
        <TokensPanel
          projectId={projectId}
          design={design}
          overrides={overrides}
          suggestions={suggestions}
          onSetOverride={setOverride}
          onApplyVariant={applyVariant}
          onDismissSuggestion={handleDismissSuggestion}
          onReset={resetOverrides}
          onClose={() => setPanelOpen(false)}
        />
      )}
      {chatOpen && (
        <ChatDock
          projectId={projectId}
          frameIds={frameIds}
          onClose={() => setChatOpen(false)}
          onJumpToFrame={jumpToFrame}
        />
      )}
      {settingsOpen && (
        <SettingsPanel
          projectId={projectId}
          settings={settings}
          design={design}
          frameCount={nodes.length}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
    </TokensSyncContext.Provider>
    </TabsContext.Provider>
    </FrameEditContext.Provider>
  )
}

const toolbarBtnStyle: React.CSSProperties = {
  background: 'rgba(255,255,255,0.9)',
  border: '1px solid #d8d8d8',
  borderRadius: 6,
  padding: '6px 10px',
  fontSize: 12,
  cursor: 'pointer',
  fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif',
  boxShadow: '0 1px 4px rgba(0,0,0,0.1)',
}

const historyButtonStyle: React.CSSProperties = {
  ...toolbarBtnStyle,
  lineHeight: '14px',
  fontSize: 16,
}

const historyErrorStyle: React.CSSProperties = {
  ...toolbarBtnStyle,
  color: '#a22',
  cursor: 'default',
  maxWidth: 260,
}

export function Canvas() {
  const { projectId } = useParams<{ projectId: string }>()
  if (!projectId) return <div>Missing project id</div>
  return (
    <ProjectEventsProvider projectId={projectId}>
      <ReactFlowProvider key={projectId}>
        <CanvasInner projectId={projectId} />
      </ReactFlowProvider>
    </ProjectEventsProvider>
  )
}

const noticeStyle: React.CSSProperties = {
  position: 'absolute',
  bottom: 24,
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: 20,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '8px 8px 8px 14px',
  background: '#111',
  color: '#fff',
  borderRadius: 8,
  boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
  fontSize: 13,
  fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif',
}

const noticeButtonStyle: React.CSSProperties = {
  background: 'rgba(255,255,255,0.12)',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  padding: '4px 10px',
  fontSize: 12,
  cursor: 'pointer',
}
