import { useState, useRef, useCallback, useEffect } from 'react'
import { jsPDF } from 'jspdf'
import type { EditorView } from '@codemirror/view'
import CodeMirror from '@uiw/react-codemirror'
import {
  loadProjects,
  createProject,
  updateProject,
  deleteProject,
} from './projectsStorage'
import {
  isFirebaseConfigured,
  onAuthChange,
  signInEmail,
  signUpEmail,
  signInGoogle,
  signOut,
} from './firebase'
import type { User } from 'firebase/auth'

function useEscapeKey(onClose: () => void) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])
}

const SKETCH_STROKE = '#1a1a1a'
const SKETCH_STROKE_WIDTH = 3

function SketchEditor({
  baseImageDataUrl,
  initialSketch,
  onSave,
  onClose,
}: {
  baseImageDataUrl: string
  initialSketch: PageSketch | undefined
  onSave: (sketch: PageSketch) => void
  onClose: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [strokes, setStrokes] = useState<SketchStroke[]>(() => initialSketch?.strokes ?? [])
  const [images, setImages] = useState<SketchImage[]>(() => initialSketch?.images ?? [])
  const [currentStroke, setCurrentStroke] = useState<{ points: { x: number; y: number }[] } | null>(null)
  const isDrawingRef = useRef(false)

  const MAX_IMG_SIZE = 300

  const getCanvasCoords = useCallback((e: React.MouseEvent) => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const scaleX = A4_WIDTH / rect.width
    const scaleY = A4_HEIGHT / rect.height
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    }
  }, [])

  const drawAll = useCallback(
    (ctx: CanvasRenderingContext2D) => {
      strokes.forEach((s) => {
        if (s.points.length < 2) return
        ctx.strokeStyle = s.stroke
        ctx.lineWidth = s.strokeWidth
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        ctx.moveTo(s.points[0].x, s.points[0].y)
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x, s.points[i].y)
        }
        ctx.stroke()
      })
      images.forEach((imgData) => {
        const img = new Image()
        img.src = imgData.dataUrl
        img.onload = () => {
          const w = imgData.width ?? Math.min(img.naturalWidth, MAX_IMG_SIZE)
          const h = imgData.height ?? Math.min(img.naturalHeight, MAX_IMG_SIZE)
          ctx.drawImage(img, imgData.x, imgData.y, w, h)
        }
      })
      if (currentStroke && currentStroke.points.length >= 2) {
        ctx.strokeStyle = SKETCH_STROKE
        ctx.lineWidth = SKETCH_STROKE_WIDTH
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        ctx.moveTo(currentStroke.points[0].x, currentStroke.points[0].y)
        for (let i = 1; i < currentStroke.points.length; i++) {
          ctx.lineTo(currentStroke.points[i].x, currentStroke.points[i].y)
        }
        ctx.stroke()
      }
    },
    [strokes, images, currentStroke]
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !baseImageDataUrl) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const img = new Image()
    img.onload = () => {
      ctx.drawImage(img, 0, 0)
      drawAll(ctx)
    }
    img.src = baseImageDataUrl
  }, [baseImageDataUrl, drawAll])

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      const coords = getCanvasCoords(e)
      if (coords) {
        isDrawingRef.current = true
        setCurrentStroke({ points: [coords] })
      }
    },
    [getCanvasCoords]
  )

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!isDrawingRef.current) return
      const coords = getCanvasCoords(e)
      if (coords) {
        setCurrentStroke((prev) =>
          prev ? { points: [...prev.points, coords] } : { points: [coords] }
        )
      }
    },
    [getCanvasCoords]
  )

  const handleMouseUp = useCallback(() => {
    if (isDrawingRef.current && currentStroke) {
      if (currentStroke.points.length >= 2) {
        setStrokes((prev) => [
          ...prev,
          {
            points: currentStroke.points,
            stroke: SKETCH_STROKE,
            strokeWidth: SKETCH_STROKE_WIDTH,
          },
        ])
      }
      setCurrentStroke(null)
      isDrawingRef.current = false
    }
  }, [currentStroke])

  const handleMouseLeave = useCallback(() => {
    if (isDrawingRef.current && currentStroke) {
      if (currentStroke.points.length >= 2) {
        setStrokes((prev) => [
          ...prev,
          {
            points: currentStroke.points,
            stroke: SKETCH_STROKE,
            strokeWidth: SKETCH_STROKE_WIDTH,
          },
        ])
      }
      setCurrentStroke(null)
      isDrawingRef.current = false
    }
  }, [currentStroke])

  const handleSave = useCallback(() => {
    onSave({ strokes, images: images.length > 0 ? images : undefined })
    onClose()
  }, [strokes, images, onSave, onClose])

  const handleUndo = useCallback(() => {
    setStrokes((prev) => prev.slice(0, -1))
  }, [])

  const handleAddImage = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const handleImageFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !file.type.startsWith('image/')) return
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      const img = new Image()
      img.onload = () => {
        let w = img.naturalWidth
        let h = img.naturalHeight
        if (w > MAX_IMG_SIZE || h > MAX_IMG_SIZE) {
          const ratio = Math.min(MAX_IMG_SIZE / w, MAX_IMG_SIZE / h)
          w = Math.round(w * ratio)
          h = Math.round(h * ratio)
        }
        setImages((prev) => [
          ...prev,
          { dataUrl, x: MARGIN, y: MARGIN + (prev.length * 180) % 400, width: w, height: h },
        ])
      }
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }, [])

  const handleRemoveImage = useCallback((index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index))
  }, [])

  useEscapeKey(onClose)

  return (
    <div className="sketch-editor-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sketch-editor-modal" onClick={(e) => e.stopPropagation()}>
        <div className="sketch-editor-header">
          <h3>Vẽ trên trang</h3>
          <div className="sketch-editor-actions">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sketch-editor-file-input"
              onChange={handleImageFile}
            />
            <button type="button" className="toolbar-reset" onClick={handleAddImage}>
              📷 Thêm ảnh PNG
            </button>
            <button type="button" className="toolbar-reset" onClick={handleUndo}>
              Hoàn tác
            </button>
            <button type="button" className="toolbar-reset" onClick={onClose}>
              Huỷ
            </button>
            <button type="button" className="export-btn" onClick={handleSave}>
              Xong
            </button>
          </div>
        </div>
        {images.length > 0 && (
          <div className="sketch-editor-images-bar">
            {images.map((img, i) => (
              <div key={i} className="sketch-editor-image-thumb">
                <img src={img.dataUrl} alt="" />
                <button
                  type="button"
                  className="sketch-editor-remove-img"
                  onClick={() => handleRemoveImage(i)}
                  title="Xoá ảnh"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="sketch-editor-canvas-wrap">
          <canvas
            ref={canvasRef}
            width={A4_WIDTH}
            height={A4_HEIGHT}
            className="sketch-editor-canvas"
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseLeave}
          />
        </div>
      </div>
    </div>
  )
}

const A4_WIDTH = 794
const A4_HEIGHT = 1123
const MARGIN = 72
/** Khoảng cách thụt đầu dòng (từ lề trái / sau đường đỏ) */
const TEXT_INDENT = 24

/** Dấu ngắt trang: dòng chứa "---" hoặc ký tự \\f (form feed) */
const PAGE_BREAK_MARKER = '\x00__PAGE_BREAK__\x00'

const FONT_OPTIONS = [
  { value: 'Georgia', label: 'Georgia' },
  { value: 'Times New Roman', label: 'Times New Roman' },
  { value: 'Arial', label: 'Arial' },
  { value: 'Inter', label: 'Inter' },
  { value: 'Roboto', label: 'Roboto' },
  { value: 'Open Sans', label: 'Open Sans' },
  { value: 'Lato', label: 'Lato' },
  { value: 'Playfair Display', label: 'Playfair Display' },
  { value: 'Be Vietnam Pro', label: 'Be Vietnam Pro' },
  { value: 'Noto Sans', label: 'Noto Sans' },
] as const

const SYSTEM_FONTS = ['Georgia', 'Times New Roman', 'Arial']

const DEFAULT_CUSTOM_FONTS: CustomFont[] = [
  { name: 'Fz Dom Casual', url: '/fonts/Fz%20Dom%20Casual.otf' },
]

function loadGoogleFont(fontFamily: string): Promise<void> {
  const id = `font-${fontFamily.replace(/\s/g, '-')}`
  if (document.getElementById(id)) return Promise.resolve()
  const link = document.createElement('link')
  link.id = id
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontFamily).replace(/%20/g, '+')}:wght@400&display=swap`
  link.rel = 'stylesheet'
  document.head.appendChild(link)
  return new Promise((resolve) => {
    link.onload = () => resolve()
    link.onerror = () => resolve()
  })
}

interface CustomFont {
  name: string
  url: string
}

async function loadCustomFont(font: CustomFont): Promise<void> {
  try {
    const fontFace = new FontFace(font.name, `url(${font.url})`)
    const loaded = await fontFace.load()
    document.fonts.add(loaded)
  } catch {
    console.warn('Không thể tải font:', font.name)
  }
}

interface RenderOptions {
  fontSize: number
  lineHeight: number
  fontFamily: string
  textColor: string
  backgroundColor: string
  rulingColor: string
  rulingOffsetY: number
}

export interface SketchStroke {
  points: { x: number; y: number }[]
  stroke: string
  strokeWidth: number
}

export interface SketchImage {
  dataUrl: string
  x: number
  y: number
  width?: number
  height?: number
}

export interface PageSketch {
  strokes: SketchStroke[]
  images?: SketchImage[]
}

interface Notebook {
  id: string
  name: string
  text: string
  options: RenderOptions
  customFonts: CustomFont[]
  sketches?: Record<string, PageSketch>
  createdAt: number
}

interface Project {
  id: string
  name: string
  notebooks: Notebook[]
  createdAt: number
}

function migrateNotebook(nb: Record<string, unknown>): Notebook {
  const n = nb as unknown as Notebook
  if (!n.sketches) n.sketches = {}
  return n
}

function migrateOldProject(old: Record<string, unknown>): Project {
  if ('notebooks' in old && Array.isArray(old.notebooks)) {
    const p = old as unknown as Project
    p.notebooks = (p.notebooks as unknown[]).map((nb) =>
      migrateNotebook(nb as Record<string, unknown>)
    )
    return p
  }
  return {
    id: (old.id as string) || crypto.randomUUID(),
    name: (old.name as string) || 'Dự án',
    notebooks: [
      {
        id: crypto.randomUUID(),
        name: 'Notebook 1',
        text: (old.text as string) || '',
        options: (old.options as RenderOptions) || DEFAULT_OPTIONS,
        customFonts: Array.isArray(old.customFonts) ? (old.customFonts as CustomFont[]) : DEFAULT_CUSTOM_FONTS,
        sketches: {},
        createdAt: (old.createdAt as number) || Date.now(),
      },
    ],
    createdAt: (old.createdAt as number) || Date.now(),
  }
}

const DEFAULT_OPTIONS: RenderOptions = {
  fontSize: 20,
  lineHeight: 2,
  fontFamily: 'Fz Dom Casual',
  textColor: '#1a1a1a',
  backgroundColor: '#faf8f0',
  rulingColor: '#d1d5db',
  rulingOffsetY: 0,
}

function wrapLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let currentLine = ''

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word
    const metrics = ctx.measureText(testLine)
    if (metrics.width > maxWidth && currentLine) {
      lines.push(currentLine)
      currentLine = word
    } else {
      currentLine = testLine
    }
  }
  if (currentLine) lines.push(currentLine)
  return lines
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split(/\n/)
  const allLines: string[] = []
  for (const para of paragraphs) {
    if (/^\s*---\s*$/.test(para)) {
      allLines.push(PAGE_BREAK_MARKER)
      continue
    }
    const lines = wrapLine(ctx, para, maxWidth)
    allLines.push(...lines)
    if (lines.length === 0 && para === '') allLines.push('')
  }
  return allLines
}

function wrapTextWithPageBreaks(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const sections = text.split(/\f/)
  const allLines: string[] = []
  for (let i = 0; i < sections.length; i++) {
    if (i > 0) allLines.push(PAGE_BREAK_MARKER)
    allLines.push(...wrapText(ctx, sections[i], maxWidth))
  }
  return allLines
}

/** Hiệu ứng hạt giấy — thêm nhiễu lên nền */
function drawPaperTexture(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  intensity = 18
): void {
  const imageData = ctx.getImageData(0, 0, width, height)
  const data = imageData.data
  for (let i = 0; i < data.length; i += 4) {
    const noise = (Math.random() - 0.5) * intensity
    data[i] = Math.max(0, Math.min(255, data[i] + noise))
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + noise))
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + noise))
  }
  ctx.putImageData(imageData, 0, 0)
}

/** Đường lề đỏ bên trái (kiểu sổ tay) */
function drawMarginLine(
  ctx: CanvasRenderingContext2D,
  opts: { margin: number; contentHeight: number }
): void {
  const { margin, contentHeight } = opts
  const marginLineX = margin + 16
  ctx.strokeStyle = 'rgba(220, 80, 80, 0.5)'
  ctx.lineWidth = 1
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.moveTo(marginLineX, MARGIN)
  ctx.lineTo(marginLineX, MARGIN + contentHeight)
  ctx.stroke()
}

function drawNotebookRulings(
  ctx: CanvasRenderingContext2D,
  opts: {
    margin: number
    contentWidth: number
    contentHeight: number
    spacing: number
    rulingColor: string
    firstRulingY: number // Dòng kẻ đầu tiên (nằm giữa 2 dòng chữ)
  }
): void {
  const { margin, contentWidth, contentHeight, spacing, rulingColor, firstRulingY } = opts
  ctx.strokeStyle = rulingColor
  ctx.lineWidth = 1
  ctx.beginPath()
  const contentTop = margin
  const contentBottom = margin + contentHeight
  // Vẽ các dòng kẻ nằm giữa 2 dòng chữ (cách nhau mỗi spacing)
  for (let y = firstRulingY; y <= contentBottom; y += spacing) {
    if (y >= contentTop) {
      ctx.moveTo(margin, y)
      ctx.lineTo(margin + contentWidth, y)
    }
  }
  for (let y = firstRulingY - spacing; y >= contentTop; y -= spacing) {
    ctx.moveTo(margin, y)
    ctx.lineTo(margin + contentWidth, y)
  }
  ctx.stroke()
}

async function loadFont(
  fontFamily: string,
  fontSize: number,
  customFonts: CustomFont[] = []
): Promise<void> {
  const name = fontFamily?.trim() || 'Georgia'
  const custom = customFonts.find((f) => f.name === name)
  if (custom) {
    await loadCustomFont(custom)
  } else if (!SYSTEM_FONTS.includes(name)) {
    await loadGoogleFont(name)
  }
  const fontSpec = `${fontSize}px "${name}"`
  try {
    await document.fonts.load(fontSpec)
  } catch {
    // Fallback nếu font chưa load xong
  }
}

function renderToPages(text: string, opts: RenderOptions): HTMLCanvasElement[] {
  const { fontSize, lineHeight, textColor, backgroundColor, rulingColor, rulingOffsetY } = opts
  const fontFamily = opts.fontFamily?.trim() || 'Georgia'
  const spacing = Math.round(fontSize * lineHeight)
  const offset = Number(rulingOffsetY) || 0
  const firstLineY = MARGIN + offset
  const fontSpec = `${fontSize}px "${fontFamily}", serif`

  const canvases: HTMLCanvasElement[] = []
  const contentWidth = A4_WIDTH - MARGIN * 2
  const contentHeight = A4_HEIGHT - MARGIN * 2

  const tempCanvas = document.createElement('canvas')
  tempCanvas.width = A4_WIDTH
  tempCanvas.height = A4_HEIGHT
  const tempCtx = tempCanvas.getContext('2d')
  if (!tempCtx) return []

  tempCtx.font = fontSpec
  const textWidth = contentWidth - TEXT_INDENT
  const lines = wrapTextWithPageBreaks(tempCtx, text || ' ', textWidth)

  let lineIndex = 0
  const maxLinesPerPage = Math.max(
    0,
    Math.floor((MARGIN + contentHeight - firstLineY) / spacing)
  )

  while (lineIndex < lines.length) {
    const canvas = document.createElement('canvas')
    canvas.width = A4_WIDTH
    canvas.height = A4_HEIGHT
    const ctx = canvas.getContext('2d')
    if (!ctx) break

    ctx.fillStyle = backgroundColor
    ctx.fillRect(0, 0, A4_WIDTH, A4_HEIGHT)
    drawPaperTexture(ctx, A4_WIDTH, A4_HEIGHT)
    drawMarginLine(ctx, { margin: MARGIN, contentHeight })
    // Dòng kẻ nằm giữa 2 dòng chữ: firstLineY + spacing/2
    drawNotebookRulings(ctx, {
      margin: MARGIN,
      contentWidth,
      contentHeight,
      spacing,
      rulingColor,
      firstRulingY: firstLineY + spacing / 2,
    })

    ctx.fillStyle = textColor
    ctx.font = fontSpec
    ctx.textBaseline = 'top'

    let y = firstLineY
    let linesThisPage = 0
    let i = lineIndex
    while (i < lines.length && linesThisPage < maxLinesPerPage) {
      const line = lines[i]
      if (line === PAGE_BREAK_MARKER) {
        break
      }
      ctx.fillText(line, MARGIN + TEXT_INDENT, y)
      y += spacing
      linesThisPage++
      i++
    }
    lineIndex = i
    if (lines[lineIndex] === PAGE_BREAK_MARKER) lineIndex++
    canvases.push(canvas)
  }

  return canvases.length > 0 ? canvases : []
}

function exportCanvasToPng(canvas: HTMLCanvasElement, filename: string): void {
  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }, 'image/png')
}

function exportAllPages(pages: HTMLCanvasElement[]): void {
  const base = `text-to-image-${Date.now()}`
  pages.forEach((canvas, i) => {
    setTimeout(() => {
      exportCanvasToPng(canvas, `${base}-trang-${i + 1}.png`)
    }, i * 300)
  })
}

function compositeSketchOnCanvas(
  baseDataUrl: string,
  sketch: PageSketch | undefined,
  canvas: HTMLCanvasElement
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const img = new Image()
  img.onload = () => {
    ctx.drawImage(img, 0, 0)
    if (sketch?.strokes?.length) {
      sketch.strokes.forEach((s) => {
        if (s.points.length < 2) return
        ctx.strokeStyle = s.stroke
        ctx.lineWidth = s.strokeWidth
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        ctx.moveTo(s.points[0].x, s.points[0].y)
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x, s.points[i].y)
        }
        ctx.stroke()
      })
    }
  }
  img.src = baseDataUrl
}

function loadImageAsPromise(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image()
    im.onload = () => resolve(im)
    im.onerror = () => reject(new Error('Failed to load image'))
    im.src = src
  })
}

function compositeSketchOnCanvasSync(
  baseDataUrl: string,
  sketch: PageSketch | undefined
): Promise<HTMLCanvasElement> {
  return loadImageAsPromise(baseDataUrl).then((baseImg) => {
    const canvas = document.createElement('canvas')
    canvas.width = A4_WIDTH
    canvas.height = A4_HEIGHT
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No context')
    ctx.drawImage(baseImg, 0, 0)
    if (sketch?.strokes?.length) {
      sketch.strokes.forEach((s) => {
        if (s.points.length < 2) return
        ctx.strokeStyle = s.stroke
        ctx.lineWidth = s.strokeWidth
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        ctx.moveTo(s.points[0].x, s.points[0].y)
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x, s.points[i].y)
        }
        ctx.stroke()
      })
    }
    if (!sketch?.images?.length) return canvas
    return sketch.images.reduce(
      (acc, imgData) =>
        acc.then(() =>
          loadImageAsPromise(imgData.dataUrl).then((im) => {
            const w = imgData.width ?? im.naturalWidth
            const h = imgData.height ?? im.naturalHeight
            ctx.drawImage(im, imgData.x, imgData.y, w, h)
          })
        ),
      Promise.resolve()
    ).then(() => canvas)
  })
}

function exportCanvasesToPdf(canvases: HTMLCanvasElement[], filename: string): void {
  if (canvases.length === 0) return
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pageWidth = 210
  const pageHeight = 297
  canvases.forEach((canvas, i) => {
    if (i > 0) pdf.addPage()
    const imgData = canvas.toDataURL('image/png')
    pdf.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight)
  })
  pdf.save(filename)
}

export default function TextToImage() {
  const [text, setText] = useState('')
  const [options, setOptions] = useState<RenderOptions>(DEFAULT_OPTIONS)
  const [customFonts, setCustomFonts] = useState<CustomFont[]>(DEFAULT_CUSTOM_FONTS)
  const [showAddFont, setShowAddFont] = useState(false)
  const [newFontName, setNewFontName] = useState('')
  const [newFontUrl, setNewFontUrl] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [renderedPages, setRenderedPages] = useState<string[]>([])
  const [zoomOpen, setZoomOpen] = useState(false)
  const [zoomPageIndex, setZoomPageIndex] = useState(0)
  const [sketchPageIndex, setSketchPageIndex] = useState<number | null>(null)
  const [displayedPages, setDisplayedPages] = useState<string[]>([])
  const pagesToShow =
    displayedPages.length === renderedPages.length ? displayedPages : renderedPages
  const [editorTheme, setEditorTheme] = useState<'light' | 'dark'>('light')
  const zoomRef = useRef<HTMLCanvasElement>(null)
  const editorViewRef = useRef<EditorView | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [projectsLoading, setProjectsLoading] = useState(true)
  const [authUser, setAuthUser] = useState<User | null>(null)
  const [showAuthModal, setShowAuthModal] = useState(false)
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null)
  const [currentNotebookId, setCurrentNotebookId] = useState<string | null>(null)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [editingNotebookId, setEditingNotebookId] = useState<string | null>(null)
  const [editingNotebookName, setEditingNotebookName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<{
    type: 'project' | 'notebook'
    projectId: string
    projectName: string
    notebookId?: string
    notebookName?: string
  } | null>(null)
  const [saveSuccess, setSaveSuccess] = useState(false)

  const currentProject = currentProjectId ? projects.find((p) => p.id === currentProjectId) : null

  const persistProject = useCallback((updated: Project) => {
    setProjects((prev) => {
      const next = prev.map((p) => (p.id === updated.id ? updated : p))
      updateProject(updated)
      return next
    })
  }, [])

  const flushCurrentToState = useCallback(() => {
    if (!currentProjectId || !currentNotebookId || !currentProject) return
    const updated: Project = {
      ...currentProject,
      notebooks: currentProject.notebooks.map((nb) =>
        nb.id === currentNotebookId
          ? { ...nb, text, options, customFonts, createdAt: nb.createdAt }
          : nb
      ),
    }
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
  }, [currentProjectId, currentNotebookId, currentProject, text, options, customFonts])

  const handleSaveNotebook = useCallback(() => {
    if (!currentProjectId || !currentNotebookId || !currentProject) return
    const updated: Project = {
      ...currentProject,
      notebooks: currentProject.notebooks.map((nb) =>
        nb.id === currentNotebookId
          ? { ...nb, text, options, customFonts, createdAt: nb.createdAt }
          : nb
      ),
    }
    persistProject(updated)
    setSaveSuccess(true)
    setTimeout(() => setSaveSuccess(false), 1800)
  }, [currentProjectId, currentNotebookId, currentProject, text, options, customFonts, persistProject])

  const handleSaveSketch = useCallback(
    (pageIndex: number, sketch: PageSketch) => {
      if (!currentProjectId || !currentNotebookId || !currentProject) return
      const updated: Project = {
        ...currentProject,
        notebooks: currentProject.notebooks.map((nb) =>
          nb.id === currentNotebookId
            ? {
                ...nb,
                sketches: {
                  ...(nb.sketches ?? {}),
                  [String(pageIndex)]: sketch,
                },
              }
            : nb
        ),
      }
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
      persistProject(updated)
      setSketchPageIndex(null)
    },
    [currentProjectId, currentNotebookId, currentProject, persistProject]
  )

  const enterProject = useCallback((project: Project) => {
    let p = project
    if (p.notebooks.length === 0) {
      const nb: Notebook = {
        id: crypto.randomUUID(),
        name: 'Notebook 1',
        text: '',
        options: DEFAULT_OPTIONS,
        customFonts: DEFAULT_CUSTOM_FONTS,
        sketches: {},
        createdAt: Date.now(),
      }
      p = { ...p, notebooks: [nb] }
      setProjects((prev) => {
        const next = prev.map((x) => (x.id === p.id ? p : x))
        updateProject(p)
        return next
      })
    }
    setCurrentProjectId(p.id)
    const first = p.notebooks[0]
    setCurrentNotebookId(first.id)
    setText(first.text)
    setOptions(first.options)
    setCustomFonts(first.customFonts.length > 0 ? first.customFonts : DEFAULT_CUSTOM_FONTS)
    setRenderedPages([])
  }, [])

  const leaveWorkspace = useCallback(() => {
    flushCurrentToState()
    setCurrentProjectId(null)
    setCurrentNotebookId(null)
  }, [flushCurrentToState])

  const handleCreateProject = useCallback(() => {
    const name = newProjectName.trim() || `Dự án ${new Date().toLocaleString('vi')}`
    const notebook: Notebook = {
      id: crypto.randomUUID(),
      name: 'Notebook 1',
      text: '',
      options: DEFAULT_OPTIONS,
      customFonts: DEFAULT_CUSTOM_FONTS,
      sketches: {},
      createdAt: Date.now(),
    }
    const project: Project = {
      id: crypto.randomUUID(),
      name,
      notebooks: [notebook],
      createdAt: Date.now(),
    }
    const next = [...projects, project]
    setProjects(next)
    createProject(project)
    setNewProjectName('')
    setShowCreateModal(false)
    enterProject(project)
  }, [projects, newProjectName, enterProject])

  const handleSelectNotebook = useCallback((nb: Notebook) => {
    flushCurrentToState()
    setCurrentNotebookId(nb.id)
    setText(nb.text)
    setOptions(nb.options)
    setCustomFonts(nb.customFonts.length > 0 ? nb.customFonts : DEFAULT_CUSTOM_FONTS)
    setRenderedPages([])
  }, [flushCurrentToState])

  const handleAddNotebook = useCallback(() => {
    if (!currentProject) return
    const projectWithEdits: Project = {
      ...currentProject,
      notebooks: currentProject.notebooks.map((nb) =>
        nb.id === currentNotebookId ? { ...nb, text, options, customFonts, createdAt: nb.createdAt } : nb
      ),
    }
    const notebook: Notebook = {
      id: crypto.randomUUID(),
      name: `Notebook ${projectWithEdits.notebooks.length + 1}`,
      text: '',
      options: DEFAULT_OPTIONS,
      customFonts: DEFAULT_CUSTOM_FONTS,
      sketches: {},
      createdAt: Date.now(),
    }
    const withNew = { ...projectWithEdits, notebooks: [...projectWithEdits.notebooks, notebook] }
    setProjects((prev) => prev.map((p) => (p.id === withNew.id ? withNew : p)))
    setCurrentNotebookId(notebook.id)
    setText(notebook.text)
    setOptions(notebook.options)
    setCustomFonts(notebook.customFonts)
    setRenderedPages([])
  }, [currentProject, currentNotebookId, text, options, customFonts])

  const handleRenameNotebook = useCallback((notebookId: string, newName: string) => {
    if (!currentProject) return
    const name = newName.trim() || 'Notebook'
    const updated: Project = {
      ...currentProject,
      notebooks: currentProject.notebooks.map((nb) =>
        nb.id === notebookId ? { ...nb, name } : nb
      ),
    }
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
    setEditingNotebookId(null)
    setEditingNotebookName('')
  }, [currentProject])

  const startRenameNotebook = useCallback((nb: Notebook, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditingNotebookId(nb.id)
    setEditingNotebookName(nb.name)
  }, [])

  const doDeleteNotebook = useCallback((notebookId: string) => {
    if (!currentProject) return
    const projectWithEdits: Project = {
      ...currentProject,
      notebooks: currentProject.notebooks.map((nb) =>
        nb.id === currentNotebookId ? { ...nb, text, options, customFonts } : nb
      ),
    }
    const notebooks = projectWithEdits.notebooks.filter((nb) => nb.id !== notebookId)
    if (notebooks.length === 0) {
      leaveWorkspace()
      const next = projects.filter((p) => p.id !== currentProject.id)
      setProjects(next)
      deleteProject(currentProject.id)
    } else {
      const updated = { ...projectWithEdits, notebooks }
      persistProject(updated)
      const nextNb = notebooks[0]
      setCurrentNotebookId(nextNb.id)
      setText(nextNb.text)
      setOptions(nextNb.options)
      setCustomFonts(nextNb.customFonts.length > 0 ? nextNb.customFonts : DEFAULT_CUSTOM_FONTS)
      setRenderedPages([])
    }
  }, [currentProject, currentNotebookId, text, options, customFonts, projects, persistProject, leaveWorkspace])

  const doDeleteProject = useCallback((id: string) => {
    const next = projects.filter((p) => p.id !== id)
    setProjects(next)
    deleteProject(id)
    if (currentProjectId === id) leaveWorkspace()
  }, [projects, currentProjectId, leaveWorkspace])

  const handleConfirmDelete = useCallback(() => {
    if (!confirmDelete) return
    if (confirmDelete.type === 'project') {
      doDeleteProject(confirmDelete.projectId)
    } else if (confirmDelete.type === 'notebook' && confirmDelete.notebookId) {
      doDeleteNotebook(confirmDelete.notebookId)
    }
    setConfirmDelete(null)
  }, [confirmDelete, doDeleteProject, doDeleteNotebook])

  const insertPageBreak = useCallback(() => {
    const view = editorViewRef.current
    if (!view) return
    const pos = view.state.selection.main.head
    view.dispatch({ changes: { from: pos, insert: '\n---\n' } })
  }, [])

  const updateOption = <K extends keyof RenderOptions>(key: K, value: RenderOptions[K]) => {
    setOptions((o) => ({ ...o, [key]: value }))
  }

  useEffect(() => {
    if (!isFirebaseConfigured()) return
    return onAuthChange((user) => setAuthUser(user))
  }, [])

  useEffect(() => {
    if (isFirebaseConfigured() && !authUser) {
      setProjects([])
      setProjectsLoading(false)
      return
    }
    loadProjects(migrateOldProject).then(({ projects: loaded }) => {
      setProjects(loaded as Project[])
      setProjectsLoading(false)
    })
  }, [authUser])

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    setEditorTheme(mq.matches ? 'dark' : 'light')
    const handler = () => setEditorTheme(mq.matches ? 'dark' : 'light')
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])


  const handleRender = useCallback(async () => {
    await loadFont(options.fontFamily, options.fontSize, customFonts)
    const canvases = renderToPages(text, options)
    if (canvases.length > 0) {
      setRenderedPages(canvases.map((c) => c.toDataURL('image/png')))
    }
  }, [text, options])

  // Tự động cập nhật preview khi tuỳ chỉnh thay đổi (đang xem kết quả)
  useEffect(() => {
    if (renderedPages.length > 0 && text.trim()) {
      loadFont(options.fontFamily, options.fontSize, customFonts).then(() => {
        const canvases = renderToPages(text, options)
        if (canvases.length > 0) {
          setRenderedPages(canvases.map((c) => c.toDataURL('image/png')))
        }
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ cập nhật khi options/customFonts thay đổi
  }, [options, customFonts])

  // Ghép sketch lên từng trang khi hiển thị
  const currentNotebook = currentProject?.notebooks.find(
    (nb) => nb.id === currentNotebookId
  )
  useEffect(() => {
    if (renderedPages.length === 0) {
      setDisplayedPages([])
      return
    }
    const sketches = currentNotebook?.sketches ?? {}
    Promise.all(
      renderedPages.map((base, i) => {
        const sketch = sketches[String(i)] as PageSketch | undefined
        const hasSketch = sketch?.strokes?.length || sketch?.images?.length
        if (!hasSketch) return Promise.resolve(base)
        return compositeSketchOnCanvasSync(base, sketch).then((c) => c.toDataURL('image/png'))
      })
    ).then(setDisplayedPages)
  }, [renderedPages, currentNotebook?.sketches])

  const getCanvasesWithSketches = useCallback(async (): Promise<HTMLCanvasElement[]> => {
    await loadFont(options.fontFamily, options.fontSize, customFonts)
    const baseCanvases = renderToPages(text, options)
    const sketches = currentNotebook?.sketches ?? {}
    const results: HTMLCanvasElement[] = []
    for (let i = 0; i < baseCanvases.length; i++) {
      const sketch = sketches[String(i)] as PageSketch | undefined
      const hasSketch = sketch?.strokes?.length || sketch?.images?.length
      if (!hasSketch) {
        results.push(baseCanvases[i])
      } else {
        const composed = await compositeSketchOnCanvasSync(
          baseCanvases[i].toDataURL('image/png'),
          sketch
        )
        results.push(composed)
      }
    }
    return results
  }, [text, options, customFonts, currentNotebook?.sketches])

  const handleExport = useCallback(async () => {
    const canvases = await getCanvasesWithSketches()
    if (canvases.length === 1) {
      exportCanvasToPng(canvases[0], `text-to-image-${Date.now()}.png`)
    } else if (canvases.length > 1) {
      exportAllPages(canvases)
    }
  }, [getCanvasesWithSketches])

  const handleExportPdf = useCallback(async () => {
    const canvases = await getCanvasesWithSketches()
    if (canvases.length > 0) {
      exportCanvasesToPdf(canvases, `text-to-image-${Date.now()}.pdf`)
    }
  }, [getCanvasesWithSketches])

  const openZoom = (pageIndex: number) => {
    setZoomPageIndex(pageIndex)
    setZoomOpen(true)
  }

  useEscapeKey(() => setZoomOpen(false))

  useEffect(() => {
    if (!zoomOpen || !zoomRef.current || !pagesToShow[zoomPageIndex]) return
    const canvas = zoomRef.current
    const img = new Image()
    img.onload = () => {
      canvas.width = A4_WIDTH
      canvas.height = A4_HEIGHT
      const ctx = canvas.getContext('2d')
      if (ctx) ctx.drawImage(img, 0, 0)
    }
    img.src = pagesToShow[zoomPageIndex]
  }, [zoomOpen, zoomPageIndex, pagesToShow])

  const handleSignIn = useCallback(async () => {
    setAuthError('')
    setAuthLoading(true)
    try {
      if (authMode === 'signin') {
        await signInEmail(authEmail.trim(), authPassword)
      } else {
        await signUpEmail(authEmail.trim(), authPassword)
      }
      setShowAuthModal(false)
      setAuthEmail('')
      setAuthPassword('')
    } catch (e: unknown) {
      const err = e as { message?: string }
      setAuthError(err?.message || 'Đã xảy ra lỗi')
    } finally {
      setAuthLoading(false)
    }
  }, [authMode, authEmail, authPassword])

  const handleSignInGoogle = useCallback(async () => {
    setAuthError('')
    setAuthLoading(true)
    try {
      await signInGoogle()
      setShowAuthModal(false)
    } catch (e: unknown) {
      const err = e as { message?: string }
      setAuthError(err?.message || 'Đã xảy ra lỗi')
    } finally {
      setAuthLoading(false)
    }
  }, [])

  const handleSignOut = useCallback(async () => {
    await signOut()
    setCurrentProjectId(null)
    setCurrentNotebookId(null)
  }, [])

  if (!currentProjectId || !currentProject) {
    const needAuth = isFirebaseConfigured() && !authUser

    return (
      <div className="text-to-image">
        {needAuth ? (
          <div className="project-select-view">
            <h1 className="project-select-title">Notebook</h1>
            <p className="project-select-subtitle">Đăng nhập để đồng bộ dữ liệu lên cloud</p>
            <div className="project-select-actions">
              <button
                type="button"
                className="project-create-btn"
                onClick={() => setShowAuthModal(true)}
              >
                Đăng nhập
              </button>
            </div>
            <p className="project-select-empty">
              Hoặc dùng phiên bản offline — tạo file .env.local và bỏ trống VITE_FIREBASE_API_KEY
            </p>
          </div>
        ) : (
        <div className="project-select-view">
          {projectsLoading ? (
            <p className="project-select-loading">Đang tải...</p>
          ) : (
            <>
          <h1 className="project-select-title">Notebook</h1>
          <p className="project-select-subtitle">Chọn dự án hoặc tạo mới để bắt đầu</p>
          {authUser && (
            <div className="project-select-auth">
              <span className="project-select-user">{authUser.email || authUser.uid}</span>
              <button
                type="button"
                className="toolbar-reset"
                onClick={handleSignOut}
              >
                Đăng xuất
              </button>
            </div>
          )}
          <div className="project-select-actions">
            <button
              type="button"
              className="project-create-btn"
              onClick={() => setShowCreateModal(true)}
            >
              + Tạo dự án mới
            </button>
          </div>
          <div className="project-select-list">
            {projects.length === 0 ? (
              <p className="project-select-empty">Chưa có dự án nào</p>
            ) : (
              projects
                .sort((a, b) => b.createdAt - a.createdAt)
                .map((p) => (
                  <div
                    key={p.id}
                    className="project-card"
                    onClick={() => enterProject(p)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && enterProject(p)}
                  >
                    <span className="project-card-name">{p.name}</span>
                    <span className="project-card-meta">{p.notebooks.length} notebook</span>
                    <button
                      type="button"
                      className="project-card-delete"
                      onClick={(e) => {
                        e.stopPropagation()
                        setConfirmDelete({
                          type: 'project',
                          projectId: p.id,
                          projectName: p.name,
                        })
                      }}
                      title="Xoá dự án"
                    >
                      ×
                    </button>
                  </div>
            ))
          )}
        </div>
        </>
          )}
        </div>
        )}

        {showAuthModal && (
          <div className="project-modal-overlay" onClick={() => setShowAuthModal(false)}>
            <div className="project-modal auth-modal" onClick={(e) => e.stopPropagation()}>
              <h3>{authMode === 'signin' ? 'Đăng nhập' : 'Đăng ký'}</h3>
              <div className="auth-form">
                <input
                  type="email"
                  className="toolbar-input project-modal-input"
                  placeholder="Email"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                />
                <input
                  type="password"
                  className="toolbar-input project-modal-input"
                  placeholder="Mật khẩu"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSignIn()}
                />
                {authError && <p className="auth-error">{authError}</p>}
                <div className="auth-actions">
                  <button
                    type="button"
                    className="export-btn"
                    onClick={handleSignIn}
                    disabled={authLoading || !authEmail.trim() || !authPassword}
                  >
                    {authMode === 'signin' ? 'Đăng nhập' : 'Đăng ký'}
                  </button>
                  <button
                    type="button"
                    className="toolbar-reset"
                    onClick={() => {
                      setAuthMode((m) => (m === 'signin' ? 'signup' : 'signin'))
                      setAuthError('')
                    }}
                  >
                    {authMode === 'signin' ? 'Tạo tài khoản' : 'Đã có tài khoản'}
                  </button>
                </div>
                <div className="auth-divider">hoặc</div>
                <button
                  type="button"
                  className="auth-google-btn"
                  onClick={handleSignInGoogle}
                  disabled={authLoading}
                >
                  Đăng nhập với Google
                </button>
              </div>
              <button
                type="button"
                className="toolbar-reset project-modal-close"
                onClick={() => setShowAuthModal(false)}
              >
                Đóng
              </button>
            </div>
          </div>
        )}

        {showCreateModal && (
          <div className="project-modal-overlay" onClick={() => setShowCreateModal(false)}>
            <div className="project-modal" onClick={(e) => e.stopPropagation()}>
              <h3>Tạo dự án mới</h3>
              <input
                type="text"
                className="toolbar-input project-modal-input"
                placeholder="Tên dự án..."
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateProject()}
              />
              <div className="project-modal-actions">
                <button type="button" className="toolbar-reset" onClick={() => setShowCreateModal(false)}>Huỷ</button>
                <button type="button" className="export-btn" onClick={handleCreateProject}>Tạo</button>
              </div>
            </div>
          </div>
        )}

        {confirmDelete && (
          <div className="project-modal-overlay" onClick={() => setConfirmDelete(null)}>
            <div className="project-modal confirm-delete-modal" onClick={(e) => e.stopPropagation()}>
              <h3>Xác nhận xoá</h3>
              <p className="confirm-delete-message">
                {confirmDelete.type === 'project'
                  ? `Bạn có chắc muốn xoá dự án "${confirmDelete.projectName}"? Toàn bộ notebook trong dự án sẽ bị xoá và không thể khôi phục.`
                  : `Bạn có chắc muốn xoá notebook "${confirmDelete.notebookName}"? Nội dung sẽ không thể khôi phục.`}
              </p>
              <div className="project-modal-actions">
                <button type="button" className="toolbar-reset" onClick={() => setConfirmDelete(null)}>Huỷ</button>
                <button type="button" className="confirm-delete-btn" onClick={handleConfirmDelete}>
                  Xác nhận xoá
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="text-to-image">
      <div className="editor-header">
        <button
          type="button"
          className="editor-back-btn"
          onClick={leaveWorkspace}
          title="Quay lại"
        >
          ←
        </button>
        <h1 className="editor-header-title">{currentProject?.name ?? 'Workspace'}</h1>
        <button
          type="button"
          className="editor-toolbar-btn"
          onClick={insertPageBreak}
          title="Chèn ngắt trang (---) tại vị trí con trỏ"
        >
          Ngắt trang
        </button>
        <button
          type="button"
          className={`toolbar-reset save-notebook-btn ${saveSuccess ? 'save-notebook-btn--success' : ''}`}
          onClick={handleSaveNotebook}
          title="Lưu notebook vào Firestore"
        >
          {saveSuccess ? '✓ Đã lưu' : 'Lưu'}
        </button>
        <button
          onClick={handleRender}
          disabled={!text.trim()}
          className="render-btn"
        >
          Render
        </button>
      </div>

      <div className="workspace-main">
        <div className="editor-container">
          <div className="editor-toolbar">
            <div className="notebook-tabs">
              {currentProject?.notebooks
                .sort((a, b) => a.createdAt - b.createdAt)
                .map((nb) => (
                  <div
                    key={nb.id}
                    className={`notebook-tab ${nb.id === currentNotebookId ? 'active' : ''}`}
                    onClick={() => !editingNotebookId && handleSelectNotebook(nb)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && !editingNotebookId && handleSelectNotebook(nb)}
                  >
                    {editingNotebookId === nb.id ? (
                      <input
                        type="text"
                        className="notebook-tab-rename-input"
                        value={editingNotebookName}
                        onChange={(e) => setEditingNotebookName(e.target.value)}
                        onBlur={() => handleRenameNotebook(nb.id, editingNotebookName)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleRenameNotebook(nb.id, editingNotebookName)
                          if (e.key === 'Escape') { setEditingNotebookId(null); setEditingNotebookName('') }
                        }}
                        onClick={(e) => e.stopPropagation()}
                        autoFocus
                      />
                    ) : (
                      <>
                        <span
                          className="notebook-tab-label"
                          onDoubleClick={(e) => startRenameNotebook(nb, e)}
                          title="Double-click để đổi tên"
                        >
                          {nb.name}
                        </span>
                        <button
                          type="button"
                          className="notebook-tab-delete"
                          onClick={(e) => {
                            e.stopPropagation()
                            setConfirmDelete({
                              type: 'notebook',
                              projectId: currentProject!.id,
                              projectName: currentProject!.name,
                              notebookId: nb.id,
                              notebookName: nb.name,
                            })
                          }}
                          title="Xoá notebook"
                        >
                          ×
                        </button>
                      </>
                    )}
                  </div>
                ))}
              <button
                type="button"
                className="notebook-tab-add"
                onClick={handleAddNotebook}
                title="Thêm notebook"
              >
                + Thêm
              </button>
            </div>
          </div>
          <CodeMirror
            value={text}
            onChange={setText}
            onCreateEditor={(view) => { editorViewRef.current = view }}
            placeholder="Nhập văn bản... (gõ --- trên dòng riêng để ngắt trang)"
            height="100%"
            minHeight="200px"
            basicSetup={{
              lineNumbers: true,
              highlightActiveLineGutter: true,
              highlightActiveLine: true,
              foldGutter: false,
              bracketMatching: false,
              closeBrackets: false,
              autocompletion: false,
              highlightSelectionMatches: false,
              searchKeymap: true,
              tabSize: 4,
            }}
            theme={editorTheme}
            editable={true}
            indentWithTab={true}
            className="codemirror-editor"
          />
        </div>

        <aside className="preview-panel">
          {renderedPages.length > 0 ? (
        <div className="result-panel">
          <div className="result-header">
            <span>
              Kết quả {renderedPages.length > 1 && `(${renderedPages.length} trang)`}
            </span>
            <button onClick={handleExport} className="export-btn">
              Xuất PNG
            </button>
            <button onClick={handleExportPdf} className="export-btn">
              Xuất PDF
            </button>
          </div>
          <div className="result-toolbar">
            <span className="result-toolbar-title">Tuỳ chỉnh</span>
            <div className="toolbar-group" title="Font chữ">
              <span className="toolbar-label">Font</span>
              <select
                value={
                  showAddFont
                    ? 'add'
                    : FONT_OPTIONS.some((f) => f.value === options.fontFamily) ||
                        customFonts.some((f) => f.name === options.fontFamily)
                      ? options.fontFamily
                      : 'custom'
                }
                onChange={(e) => {
                  const v = e.target.value
                  if (v === 'add') {
                    setShowAddFont(true)
                  } else {
                    updateOption('fontFamily', v === 'custom' ? '' : v)
                  }
                }}
                className="toolbar-select"
              >
                {FONT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
                {customFonts.map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.name} (của tôi)
                  </option>
                ))}
                <option value="add">+ Thêm font của tôi</option>
                <option value="custom">Tên font Google...</option>
              </select>
            </div>
            {showAddFont && (
              <div className="add-font-form">
                <input
                  type="text"
                  placeholder="Tên font (vd: My Font)"
                  value={newFontName}
                  onChange={(e) => setNewFontName(e.target.value)}
                  className="toolbar-input"
                />
                <input
                  type="text"
                  placeholder="URL file font (.ttf, .otf, .woff2)"
                  value={newFontUrl}
                  onChange={(e) => setNewFontUrl(e.target.value)}
                  className="toolbar-input toolbar-font-input"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2"
                  className="add-font-file-input"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) {
                      setNewFontUrl(URL.createObjectURL(file))
                      if (!newFontName) setNewFontName(file.name.replace(/\.[^.]+$/, ''))
                    }
                  }}
                />
                <button
                  type="button"
                  className="toolbar-reset"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Chọn file
                </button>
                <button
                  type="button"
                  className="export-btn add-font-btn"
                  onClick={() => {
                    if (newFontName.trim() && newFontUrl.trim()) {
                      setCustomFonts((prev) => [...prev, { name: newFontName.trim(), url: newFontUrl.trim() }])
                      updateOption('fontFamily', newFontName.trim())
                      setNewFontName('')
                      setNewFontUrl('')
                      setShowAddFont(false)
                    }
                  }}
                >
                  Thêm
                </button>
                <button
                  type="button"
                  className="toolbar-reset"
                  onClick={() => {
                    setShowAddFont(false)
                    setNewFontName('')
                    setNewFontUrl('')
                  }}
                >
                  Huỷ
                </button>
              </div>
            )}
            {(!options.fontFamily ||
              (!FONT_OPTIONS.some((f) => f.value === options.fontFamily) &&
                !customFonts.some((f) => f.name === options.fontFamily))) &&
              !showAddFont && (
                <div className="toolbar-group" title="Tên font từ Google Fonts">
                  <input
                    type="text"
                    placeholder="Tên font Google (vd: Nunito)"
                    value={options.fontFamily}
                    onChange={(e) => {
                      const v = e.target.value.trim()
                      updateOption('fontFamily', v || 'Georgia')
                    }}
                    className="toolbar-input toolbar-font-input"
                  />
                </div>
              )}
            <div className="toolbar-group" title="Font size">
              <span className="toolbar-label">Font</span>
              <input
                type="number"
                min={10}
                max={32}
                value={options.fontSize}
                onChange={(e) => updateOption('fontSize', Math.max(10, Math.min(32, +e.target.value)))}
                className="toolbar-input"
              />
            </div>
            <div className="toolbar-group" title="Line height">
              <span className="toolbar-label">Line</span>
              <input
                type="number"
                min={1}
                max={3}
                step={0.1}
                value={options.lineHeight}
                onChange={(e) =>
                  updateOption('lineHeight', Math.max(1, Math.min(3, +e.target.value)))
                }
                className="toolbar-input"
              />
            </div>
            <div className="toolbar-group" title="Độ lệch dòng kẻ (px): dương = dịch xuống">
              <span className="toolbar-label">Offset</span>
              <input
                type="number"
                min={-100}
                max={100}
                value={options.rulingOffsetY}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10)
                  updateOption('rulingOffsetY', isNaN(v) ? 0 : Math.max(-100, Math.min(100, v)))
                }}
                className="toolbar-input toolbar-input-narrow"
              />
            </div>
            <div className="toolbar-divider" />
            <div className="toolbar-group toolbar-colors" title="Màu chữ">
              <input
                type="color"
                value={options.textColor}
                onChange={(e) => updateOption('textColor', e.target.value)}
                className="toolbar-color"
              />
            </div>
            <div className="toolbar-group toolbar-colors" title="Màu nền">
              <input
                type="color"
                value={options.backgroundColor}
                onChange={(e) => updateOption('backgroundColor', e.target.value)}
                className="toolbar-color"
              />
            </div>
            <div className="toolbar-group toolbar-colors" title="Màu dòng kẻ">
              <input
                type="color"
                value={options.rulingColor}
                onChange={(e) => updateOption('rulingColor', e.target.value)}
                className="toolbar-color"
              />
            </div>
            <button
              type="button"
              className="toolbar-reset"
              onClick={() => setOptions(DEFAULT_OPTIONS)}
              title="Đặt lại mặc định"
            >
              Reset
            </button>
          </div>
          <div className="result-pages">
            {pagesToShow.map((dataUrl, i) => (
              <div
                key={i}
                className="result-page"
                onClick={() => openZoom(i)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && openZoom(i)}
                aria-label={`Phóng to trang ${i + 1}`}
              >
                <img src={dataUrl} alt={`Trang ${i + 1}`} />
                <button
                  type="button"
                  className="result-page-sketch-btn"
                  onClick={(e) => {
                    e.stopPropagation()
                    setSketchPageIndex(i)
                  }}
                  title="Vẽ sketch trên trang này"
                >
                  ✏️ Vẽ
                </button>
                {pagesToShow.length > 1 && (
                  <span className="result-page-num">Trang {i + 1}</span>
                )}
              </div>
            ))}
          </div>
        </div>
          ) : (
            <div className="preview-placeholder">
              <p>Nhấn <strong>Render</strong> để xem preview</p>
            </div>
          )}
        </aside>
      </div>

      {confirmDelete && (
        <div className="project-modal-overlay" onClick={() => setConfirmDelete(null)}>
          <div className="project-modal confirm-delete-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Xác nhận xoá</h3>
            <p className="confirm-delete-message">
              {confirmDelete.type === 'project'
                ? `Bạn có chắc muốn xoá dự án "${confirmDelete.projectName}"? Toàn bộ notebook trong dự án sẽ bị xoá và không thể khôi phục.`
                : `Bạn có chắc muốn xoá notebook "${confirmDelete.notebookName}"? Nội dung sẽ không thể khôi phục.`}
            </p>
            <div className="project-modal-actions">
              <button type="button" className="toolbar-reset" onClick={() => setConfirmDelete(null)}>Huỷ</button>
              <button type="button" className="confirm-delete-btn" onClick={handleConfirmDelete}>
                Xác nhận xoá
              </button>
            </div>
          </div>
        </div>
      )}

      {sketchPageIndex !== null &&
        renderedPages[sketchPageIndex] &&
        currentNotebook && (
          <SketchEditor
            baseImageDataUrl={renderedPages[sketchPageIndex]}
            initialSketch={currentNotebook.sketches?.[String(sketchPageIndex)]}
            onSave={(sketch) => handleSaveSketch(sketchPageIndex, sketch)}
            onClose={() => setSketchPageIndex(null)}
          />
        )}

      {zoomOpen && pagesToShow.length > 0 && (
        <div
          className="preview-zoom-overlay"
          onClick={() => setZoomOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Xem phóng to"
        >
          <div className="preview-zoom-content" onClick={(e) => e.stopPropagation()}>
            <div className="preview-zoom-toolbar">
              <button
                className="preview-zoom-close"
                onClick={() => setZoomOpen(false)}
                aria-label="Đóng"
              >
                ×
              </button>
              {pagesToShow.length > 1 && (
                <div className="preview-zoom-nav">
                  <button
                    onClick={() => setZoomPageIndex((i) => Math.max(0, i - 1))}
                    disabled={zoomPageIndex === 0}
                    aria-label="Trang trước"
                  >
                    ‹
                  </button>
                  <span>
                    {zoomPageIndex + 1} / {pagesToShow.length}
                  </span>
                  <button
                    onClick={() =>
                      setZoomPageIndex((i) =>
                        Math.min(pagesToShow.length - 1, i + 1)
                      )
                    }
                    disabled={zoomPageIndex === pagesToShow.length - 1}
                    aria-label="Trang sau"
                  >
                    ›
                  </button>
                </div>
              )}
            </div>
            <canvas
              ref={zoomRef}
              className="preview-zoom-canvas"
              style={{ maxWidth: '90vw', maxHeight: '90vh', width: A4_WIDTH, height: A4_HEIGHT }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
