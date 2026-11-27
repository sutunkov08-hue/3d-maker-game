import { Logger } from "../core/log.ts";

const log = new Logger("Input");

export type InputAction = string;
export type DeviceKind = "keyboard" | "mouse" | "gamepad" | "touch";

interface Binding {
  action: InputAction;
  device: DeviceKind;
  code: string;
  scale?: number;
}

export class InputSystem {
  private bindings: Binding[] = [];
  private heldCodes = new Set<string>();
  private pressedThisFrame = new Set<string>();
  private releasedThisFrame = new Set<string>();
  private mouseDelta = [0, 0];
  private mousePosition = [0, 0];
  private wheelDelta = 0;
  private pointerLocked = false;
  private virtualAxes = new Map<string, number>();
  private actionsHeld = new Set<InputAction>();
  private actionsPressed = new Set<InputAction>();
  private actionsReleased = new Set<InputAction>();
  private attached: EventTarget[] = [];
  private element: HTMLElement | null = null;
  private touchStart = new Map<number, [number, number]>();
  touchActive = false;
  private gamepadPrevButtons = new Map<number, boolean>();

  attach(element: HTMLElement, requestPointerLockOnClick = true): void {
    this.element = element;
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    element.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("mousemove", this.onMouseMove);
    element.addEventListener("wheel", this.onWheel, { passive: false });
    element.addEventListener("touchstart", this.onTouchStart, { passive: false });
    element.addEventListener("touchmove", this.onTouchMove, { passive: false });
    element.addEventListener("touchend", this.onTouchEnd);
    element.addEventListener("contextmenu", this.onContextMenu);
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    this.attached = [window, element, document];
    if (requestPointerLockOnClick) {
      element.addEventListener("click", () => this.requestPointerLock());
    }
    log.info("input system attached");
  }

  detach(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    if (this.element) {
      this.element.removeEventListener("mousedown", this.onMouseDown);
      this.element.removeEventListener("mouseup", this.onMouseUp);
      this.element.removeEventListener("mousemove", this.onMouseMove);
      this.element.removeEventListener("wheel", this.onWheel);
      this.element.removeEventListener("touchstart", this.onTouchStart);
      this.element.removeEventListener("touchmove", this.onTouchMove);
      this.element.removeEventListener("touchend", this.onTouchEnd);
      this.element.removeEventListener("contextmenu", this.onContextMenu);
    }
    document.removeEventListener("pointerlockchange", this.onPointerLockChange);
    this.attached = [];
    this.element = null;
  }

  bindAction(action: InputAction, device: DeviceKind, code: string, scale = 1): void {
    this.bindings.push({ action, device, code, scale });
  }

  bindDefaults(): void {
    this.bindAction("moveForward", "keyboard", "KeyW", 1);
    this.bindAction("moveForward", "keyboard", "ArrowUp", 1);
    this.bindAction("moveBackward", "keyboard", "KeyS", 1);
    this.bindAction("moveBackward", "keyboard", "ArrowDown", 1);
    this.bindAction("moveLeft", "keyboard", "KeyA", 1);
    this.bindAction("moveRight", "keyboard", "KeyD", 1);
    this.bindAction("jump", "keyboard", "Space", 1);
    this.bindAction("sprint", "keyboard", "ShiftLeft", 1);
    this.bindAction("crouch", "keyboard", "KeyC", 1);
    this.bindAction("interact", "keyboard", "KeyE", 1);
    this.bindAction("attack", "mouse", "Mouse0", 1);
    this.bindAction("aim", "mouse", "Mouse2", 1);
    this.bindAction("lookX", "mouse", "axisX", 1);
    this.bindAction("lookY", "mouse", "axisY", 1);
    this.bindAction("pause", "keyboard", "Escape", 1);
    this.bindAction("toggleEditor", "keyboard", "F1", 1);
    this.bindAction("console", "keyboard", "Backquote", 1);
    this.bindAction("gamepadLookX", "gamepad", "axis0", 1);
    this.bindAction("gamepadLookY", "gamepad", "axis1", 1);
    this.bindAction("gamepadMoveX", "gamepad", "axis2", 1);
    this.bindAction("gamepadMoveY", "gamepad", "axis3", 1);
    this.bindAction("gamepadJump", "gamepad", "button0", 1);
  }

  setVirtualAxis(action: InputAction, value: number): void {
    this.virtualAxes.set(action, value);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    this.heldCodes.add(e.code);
    this.pressedThisFrame.add(e.code);
    if (e.code === "Backquote" || e.code === "F1" || e.code === "Escape") e.preventDefault();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.heldCodes.delete(e.code);
    this.releasedThisFrame.add(e.code);
  };

  private onMouseDown = (e: MouseEvent): void => {
    const code = `Mouse${e.button}`;
    this.heldCodes.add(code);
    this.pressedThisFrame.add(code);
  };

  private onMouseUp = (e: MouseEvent): void => {
    const code = `Mouse${e.button}`;
    this.heldCodes.delete(code);
    this.releasedThisFrame.add(code);
  };

  private onMouseMove = (e: MouseEvent): void => {
    this.mousePosition = [e.clientX, e.clientY];
    if (this.pointerLocked) {
      this.mouseDelta[0] += e.movementX;
      this.mouseDelta[1] += e.movementY;
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.wheelDelta += e.deltaY;
  };

  private onTouchStart = (e: TouchEvent): void => {
    e.preventDefault();
    this.touchActive = true;
    for (const touch of Array.from(e.changedTouches)) {
      this.touchStart.set(touch.identifier, [touch.clientX, touch.clientY]);
      this.heldCodes.add("Touch");
      this.pressedThisFrame.add("Touch");
    }
  };

  private onTouchMove = (e: TouchEvent): void => {
    for (const touch of Array.from(e.changedTouches)) {
      const start = this.touchStart.get(touch.identifier);
      if (start) {
        this.mouseDelta[0] += (touch.clientX - start[0]) * 1.5;
        this.mouseDelta[1] += (touch.clientY - start[1]) * 1.5;
        this.touchStart.set(touch.identifier, [touch.clientX, touch.clientY]);
      }
    }
  };

  private onTouchEnd = (e: TouchEvent): void => {
    for (const touch of Array.from(e.changedTouches)) this.touchStart.delete(touch.identifier);
    if (this.touchStart.size === 0) {
      this.touchActive = false;
      this.heldCodes.delete("Touch");
      this.releasedThisFrame.add("Touch");
    }
  };

  private onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.element;
  };

  requestPointerLock(): void {
    this.element?.requestPointerLock();
  }

  exitPointerLock(): void {
    if (this.pointerLocked) document.exitPointerLock();
  }

  get isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  private pollGamepads(): void {
    if (typeof navigator === "undefined" || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (!pad) continue;
      for (const binding of this.bindings) {
        if (binding.device !== "gamepad") continue;
        if (binding.code.startsWith("axis")) {
          const idx = Number(binding.code.slice(4));
          const value = pad.axes[idx] ?? 0;
          if (Math.abs(value) > 0.15) this.heldCodes.add(binding.code);
          else this.heldCodes.delete(binding.code);
        } else if (binding.code.startsWith("button")) {
          const idx = Number(binding.code.slice(6));
          const pressed = pad.buttons[idx]?.pressed ?? false;
          const prev = this.gamepadPrevButtons.get(idx) ?? false;
          if (pressed && !prev) {
            this.heldCodes.add(binding.code);
            this.pressedThisFrame.add(binding.code);
          } else if (!pressed && prev) {
            this.heldCodes.delete(binding.code);
            this.releasedThisFrame.add(binding.code);
          }
          this.gamepadPrevButtons.set(idx, pressed);
        }
      }
    }
  }

  isDown(action: InputAction): boolean {
    if (this.virtualAxes.has(action) && this.virtualAxes.get(action) !== 0) return true;
    return this.actionsHeld.has(action);
  }

  wasPressed(action: InputAction): boolean {
    return this.actionsPressed.has(action);
  }

  wasReleased(action: InputAction): boolean {
    return this.actionsReleased.has(action);
  }

  axis(action: InputAction): number {
    const virtual = this.virtualAxes.get(action);
    if (virtual !== undefined) return virtual;
    let value = 0;
    for (const binding of this.bindings) {
      if (binding.action !== action) continue;
      if (binding.device === "keyboard" && this.heldCodes.has(binding.code)) value = Math.max(value, 1);
      else if (binding.device === "mouse" && binding.code.startsWith("axis")) {
        value += binding.code === "axisX" ? this.mouseDelta[0] : this.mouseDelta[1];
      } else if (binding.device === "gamepad" && binding.code.startsWith("axis") && this.heldCodes.has(binding.code)) {
        const pad = navigator.getGamepads?.()[0];
        const idx = Number(binding.code.slice(4));
        value += pad?.axes[idx] ?? 0;
      } else if (binding.device === "gamepad" && binding.code.startsWith("button") && this.heldCodes.has(binding.code)) {
        value = Math.max(value, 1);
      } else if (binding.device === "mouse" && this.heldCodes.has(binding.code)) {
        value = Math.max(value, 1);
      } else if (binding.device === "keyboard" && this.heldCodes.has("Touch")) {
        value = Math.max(value, 1);
      }
    }
    return value;
  }

  get mouseMovement(): [number, number] {
    return [this.mouseDelta[0], this.mouseDelta[1]];
  }

  get scroll(): number {
    return this.wheelDelta;
  }

  endFrame(): void {
    this.pollGamepads();
    this.actionsHeld.clear();
    this.actionsPressed.clear();
    this.actionsReleased.clear();
    for (const binding of this.bindings) {
      if (binding.device === "gamepad" && binding.code.startsWith("axis")) continue;
      if (this.heldCodes.has(binding.code)) this.actionsHeld.add(binding.action);
      if (this.pressedThisFrame.has(binding.code)) this.actionsPressed.add(binding.action);
      if (this.releasedThisFrame.has(binding.code)) this.actionsReleased.add(binding.action);
    }
    for (const [action, value] of this.virtualAxes) {
      if (value !== 0) {
        this.actionsHeld.add(action);
        this.actionsPressed.add(action);
      }
    }
    this.mouseDelta = [0, 0];
    this.wheelDelta = 0;
    this.pressedThisFrame.clear();
    this.releasedThisFrame.clear();
  }
}
