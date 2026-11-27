import { Logger } from "../core/log.ts";

const log = new Logger("UI");

export type UIElementKind = "button" | "label" | "panel" | "slider" | "checkbox" | "textfield" | "image" | "select";

export interface UIStyle {
  x: number;
  y: number;
  width: number;
  height: number;
  background?: string;
  border?: string;
  borderRadius?: number;
  color?: string;
  fontSize?: number;
  padding?: number;
  align?: "left" | "center" | "right";
  visible?: boolean;
}

export interface UIRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UIWidget {
  id: string;
  kind: UIElementKind;
  style: UIStyle;
  text: string;
  value: number;
  options: string[];
  checked: boolean;
  onClick?: () => void;
  onChange?: (value: number | boolean | string) => void;
}

export interface WorldSpaceAnchor {
  entity: number;
  offsetX: number;
  offsetY: number;
  widgetId: string;
}

export interface LocalizationTable {
  [key: string]: string;
}

export class UIRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private widgets = new Map<string, UIWidget>();
  private zOrder: string[] = [];
  private mouseX = 0;
  private mouseY = 0;
  private mouseDown = false;
  private clickedId: string | null = null;
  private hot: string | null = null;
  private dpr = 1;
  private localization = new Map<string, LocalizationTable>();
  private language = "en";
  private worldAnchors: WorldSpaceAnchor[] = [];
  private overlay: HTMLDivElement;
  onWidgetClick: ((id: string) => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D context unavailable for UI layer");
    this.ctx = ctx;
    this.overlay = document.createElement("div");
    this.overlay.style.position = "absolute";
    this.overlay.style.inset = "0";
    this.overlay.style.pointerEvents = "none";
    document.body.appendChild(this.overlay);
    canvas.addEventListener("mousemove", (e) => {
      const rect = canvas.getBoundingClientRect();
      this.mouseX = e.clientX - rect.left;
      this.mouseY = e.clientY - rect.top;
    });
    canvas.addEventListener("mousedown", () => {
      this.mouseDown = true;
      this.clickedId = this.hot;
    });
    canvas.addEventListener("mouseup", () => {
      this.mouseDown = false;
      if (this.clickedId) {
        const widget = this.widgets.get(this.clickedId);
        if (widget) {
          widget.onClick?.();
          this.onWidgetClick?.(widget.id);
        }
      }
      this.clickedId = null;
    });
    log.info("UI renderer attached (canvas immediate-mode + HTML overlay)");
  }

  registerLocalization(language: string, table: LocalizationTable): void {
    this.localization.set(language, table);
  }

  setLanguage(language: string): void {
    this.language = language;
  }

  tr(key: string): string {
    return this.localization.get(this.language)?.[key] ?? this.localization.get("en")?.[key] ?? key;
  }

  addWidget(widget: UIWidget): void {
    this.widgets.set(widget.id, widget);
    if (!this.zOrder.includes(widget.id)) this.zOrder.push(widget.id);
  }

  removeWidget(id: string): void {
    this.widgets.delete(id);
    this.zOrder = this.zOrder.filter((w) => w !== id);
  }

  clear(): void {
    this.widgets.clear();
    this.zOrder = [];
  }

  setWorldAnchors(anchors: WorldSpaceAnchor[]): void {
    this.worldAnchors = anchors;
  }

  private scaledStyle(style: UIStyle): UIStyle {
    return { ...style, x: style.x * this.dpr, y: style.y * this.dpr, width: style.width * this.dpr, height: style.height * this.dpr, fontSize: (style.fontSize ?? 14) * this.dpr };
  }

  private inside(style: UIStyle): boolean {
    const s = this.scaledStyle(style);
    return this.mouseX >= s.x && this.mouseX <= s.x + s.width && this.mouseY >= s.y && this.mouseY <= s.y + s.height;
  }

  private drawRect(style: UIStyle): void {
    const s = this.scaledStyle(style);
    const ctx = this.ctx;
    ctx.beginPath();
    const r = style.borderRadius ?? 0;
    if (r > 0) {
      ctx.roundRect(s.x, s.y, s.width, s.height, r * this.dpr);
    } else {
      ctx.rect(s.x, s.y, s.width, s.height);
    }
    if (style.background) {
      ctx.fillStyle = style.background;
      ctx.fill();
    }
    if (style.border) {
      ctx.strokeStyle = style.border;
      ctx.lineWidth = 1 * this.dpr;
      ctx.stroke();
    }
  }

  private drawText(text: string, style: UIStyle): void {
    const s = this.scaledStyle(style);
    const ctx = this.ctx;
    ctx.fillStyle = style.color ?? "#ffffff";
    ctx.font = `${s.fontSize}px system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    const padding = (style.padding ?? 8) * this.dpr;
    if (style.align === "center") {
      ctx.textAlign = "center";
      ctx.fillText(text, s.x + s.width / 2, s.y + s.height / 2);
    } else if (style.align === "right") {
      ctx.textAlign = "right";
      ctx.fillText(text, s.x + s.width - padding, s.y + s.height / 2);
    } else {
      ctx.textAlign = "left";
      ctx.fillText(text, s.x + padding, s.y + s.height / 2);
    }
  }

  render(viewProjection: Float32Array | null, worldPositions: Map<number, Float32Array> | null): void {
    const ctx = this.ctx;
    this.dpr = window.devicePixelRatio || 1;
    const w = Math.floor(this.canvas.clientWidth * this.dpr);
    const h = Math.floor(this.canvas.clientHeight * this.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    ctx.clearRect(0, 0, w, h);
    this.hot = null;

    for (const id of this.zOrder) {
      const widget = this.widgets.get(id);
      if (!widget || widget.style.visible === false) continue;
      let style = widget.style;
      let text = widget.text;
      if (worldPositions && viewProjection) {
        const anchor = this.worldAnchors.find((a) => a.widgetId === id);
        if (anchor) {
          const pos = worldPositions.get(anchor.entity);
          if (!pos) continue;
          const vp = viewProjection;
          const cx = vp[0] * pos[0] + vp[4] * pos[1] + vp[8] * pos[2] + vp[12];
          const cy = vp[1] * pos[0] + vp[5] * pos[1] + vp[9] * pos[2] + vp[13];
          const cw = vp[3] * pos[0] + vp[7] * pos[1] + vp[11] * pos[2] + vp[15];
          if (cw <= 0) continue;
          style = {
            ...style,
            x: ((cx / cw) * 0.5 + 0.5) * this.canvas.clientWidth + anchor.offsetX,
            y: ((cy / cw) * -0.5 + 0.5) * this.canvas.clientHeight + anchor.offsetY,
          };
        }
      }
      if (this.inside(widget.style)) this.hot = id;
      const hovered = this.hot === id;

      switch (widget.kind) {
        case "panel":
          this.drawRect(style);
          break;
        case "label":
          this.drawRect(style);
          this.drawText(this.tr(text), style);
          break;
        case "button":
          this.drawRect({ ...style, background: hovered ? this.lighten(style.background ?? "#333", 0.2) : style.background ?? "#333" });
          this.drawText(this.tr(text), style);
          break;
        case "checkbox":
          this.drawRect(style);
          this.ctx.fillStyle = widget.checked ? "#4caf50" : "#666";
          this.ctx.fillRect(style.x * this.dpr + 4, style.y * this.dpr + 4, style.width * this.dpr - 8, style.height * this.dpr - 8);
          break;
        case "slider": {
          this.drawRect(style);
          const t = Math.min(Math.max(widget.value, 0), 1);
          this.ctx.fillStyle = "#4a90d9";
          this.ctx.fillRect(style.x * this.dpr, style.y * this.dpr, style.width * this.dpr * t, style.height * this.dpr);
          this.drawText(text, style);
          break;
        }
        case "textfield":
          this.drawRect({ ...style, border: hovered ? "#7ab8ff" : style.border });
          this.drawText(widget.text, style);
          break;
        case "select":
          this.drawRect(style);
          this.drawText(`${this.tr(widget.text)}: ${widget.options[Math.floor(widget.value)] ?? ""}`, style);
          break;
        case "image":
          this.drawRect(style);
          break;
      }
    }
  }

  private lighten(hex: string, amount: number): string {
    if (!hex.startsWith("#") || hex.length < 7) return hex;
    const r = Math.min(255, parseInt(hex.slice(1, 3), 16) + Math.floor(amount * 255));
    const g = Math.min(255, parseInt(hex.slice(3, 5), 16) + Math.floor(amount * 255));
    const b = Math.min(255, parseInt(hex.slice(5, 7), 16) + Math.floor(amount * 255));
    return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
  }

  addHtmlOverlay(element: HTMLElement): void {
    element.style.pointerEvents = "auto";
    this.overlay.appendChild(element);
  }

  dispose(): void {
    this.overlay.remove();
  }
}
