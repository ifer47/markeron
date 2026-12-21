export type DragMode = 'off' | 'hover' | 'modifier'

export interface ToolbarPositionConfig {
  left: number
  top: number
  coordSpace?: 'logical' | 'physical'
}

export interface AppConfig {
  configVersion?: number
  shortcuts: {
    toggleDrawing: string
    clearDrawing: string
    togglePenetration: string
    screenshot: string
    pinFromClipboard: string
    /** Static zoom (freeze + magnify the screen). Empty = unbound. */
    zoom: string
  }
  general: {
    dragMode?: DragMode
    /** @deprecated Read for migration only; use dragMode */
    enableDragging?: boolean
    /** @deprecated Read for migration only; use dragMode */
    dragRequiresModifier?: boolean
    locale?: string
    preserveDrawings: boolean
    whiteboardPreserveDrawings: boolean
    angleSnapStep?: number
    toolbarVisibility?: ToolbarVisibility
    defaultEntryMode?: DefaultEntryMode
    whiteboardBackground?: WhiteboardBackground
    /** Grid drawn on the whiteboard under the ink. Default `none` (plain board). */
    whiteboardPattern?: WhiteboardPattern
    eraserMode?: EraserMode
    laserMode?: LaserMode
    penCursorStyle?: PenCursorStyle
    /** Clockwise pen cursor rotation from upright around its tip (0–359°); 0° vertical, 90° horizontal. Default 32. */
    penCursorRotation?: number
    crosshairCursorStyle?: CrosshairCursorStyle
    /** Select tool shape remembered across sessions: rectangle marquee or free-form lasso. */
    selectionMode?: SelectionMode
    /** Custom drawing cursor size in percent (100 / 125 / 150 / 200). Default 100. */
    cursorScale?: number
    /** After one arrow/rect/ellipse/line stroke, switch back to pen. Default off. */
    autoRevertToPen?: boolean
    /** Arrow head at the press point, tail follows the pointer. Default off. */
    reverseArrowDirection?: boolean
    /** Full-screen dashed guide lines through the pointer for precise placement. Default off. */
    guideLines?: boolean
    /**
     * 毛笔字效果: pen width follows nib speed, with a 露锋 entry and a 出锋 exit.
     * The config key predates the brush profile — it still gates both. Default on.
     */
    inkTaper?: boolean
    lineWidths?: {
      stroke: number
      highlighter: number
      eraser: number
      text: number
    }
    /**
     * User 8-swatch palette for the toolbar and Q / E cycling (uppercase `#RRGGBB`).
     * Missing or empty = built-in palette; see utils/colorOrder.
     */
    colorOrder?: string[]
    /**
     * Most recently confirmed custom colors (uppercase `#RRGGBB`, newest first, max 8).
     */
    recentColors?: string[]
    /**
     * Last selected drawing color (uppercase `#RRGGBB`). Missing = built-in default.
     */
    drawingColor?: string
    /**
     * Last selected shape fill color (uppercase `#RRGGBB`). Missing / null = follow outline color.
     */
    shapeFillColor?: string | null
    /**
     * Last selected shape fill opacity (`0` / `0.25` / `0.5` / `0.75` / `1`). Default `0` (outline only).
     */
    shapeFill?: number
    autoStart?: boolean
    theme?: 'dark' | 'light' | 'system'
  }
  /** Window/panel state that is not exposed as a settings toggle. */
  ui?: {
    toolbarPosition?: ToolbarPositionConfig
    toolbarWindowPosition?: ToolbarPositionConfig
  }
}

export type ToolbarVisibility = 'space' | 'always'
export type DefaultEntryMode = 'screen' | 'whiteboard'
export type WhiteboardBackground = 'white' | 'black'
export type WhiteboardPattern = 'none' | 'dots'
export type EraserMode = 'stroke' | 'object'
export type LaserMode = 'trail' | 'writing'
export type PenCursorStyle = 'pen' | 'dot'
export type CrosshairCursorStyle = 'crosshair' | 'dot'
export type SelectionMode = 'rect' | 'lasso'

export type ShortcutIssueKind = 'invalid' | 'duplicate' | 'unavailable'

/** One per-action shortcut problem returned by `save_shortcuts`. */
export interface ShortcutIssue {
  /** Config key of the offending action, e.g. `zoom`. */
  action: keyof AppConfig['shortcuts']
  kind: ShortcutIssueKind
  /** The accelerator as stored in config. */
  keys: string
  /** For duplicates: the action that already owns the chord. */
  conflictsWith?: keyof AppConfig['shortcuts']
}

export interface ShortcutSaveResult {
  /** False when a hard problem blocked the save. */
  ok: boolean
  issues: ShortcutIssue[]
}
