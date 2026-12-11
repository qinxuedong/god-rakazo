import type { SandboxInput } from "./computer-spec.js";

export function xdotoolCommand(input: SandboxInput): string[] {
  if (input.kind === "key") {
    const key = mapKey(input.key);
    const mods = (input.modifiers ?? []).map(mapKey);
    const combo = [...mods, key].join("+");
    return ["xdotool", "key", "--clearmodifiers", combo];
  }
  if (input.kind === "pointer") {
    const btn = input.button === "right" ? "3" : "1";
    if (input.type === "move")
      return ["xdotool", "mousemove", "--", String(input.x), String(input.y)];
    if (input.type === "down") {
      return ["xdotool", "mousemove", "--", String(input.x), String(input.y), "mousedown", btn];
    }
    if (input.type === "up") return ["xdotool", "mouseup", btn];
    return ["xdotool", "mousemove", "--", String(input.x), String(input.y), "click", btn];
  }
  return ["xdotool", "type", "--clearmodifiers", "--", input.text];
}

function mapKey(key: string) {
  const lower = key.toLowerCase();
  if (lower === "enter" || lower === "return") return "Return";
  if (lower === "esc" || lower === "escape") return "Escape";
  if (lower === "space") return "space";
  if (lower === "tab") return "Tab";
  if (lower === "backspace") return "BackSpace";
  if (lower === "ctrl" || lower === "control") return "ctrl";
  if (lower === "alt") return "alt";
  if (lower === "shift") return "shift";
  if (lower === "meta" || lower === "cmd" || lower === "super") return "super";
  if (lower === "pagedown" || lower === "page_down" || lower === "pgdn") return "Page_Down";
  if (lower === "pageup" || lower === "page_up" || lower === "pgup") return "Page_Up";
  if (lower === "arrowup" || lower === "up") return "Up";
  if (lower === "arrowdown" || lower === "down") return "Down";
  if (lower === "arrowleft" || lower === "left") return "Left";
  if (lower === "arrowright" || lower === "right") return "Right";
  if (lower === "delete" || lower === "del") return "Delete";
  if (lower === "home") return "Home";
  if (lower === "end") return "End";
  if (lower === "insert" || lower === "ins") return "Insert";
  return key;
}
