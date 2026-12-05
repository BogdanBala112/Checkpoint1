"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import "./ghost-type.css";

export type GhostTypeAlign = "left" | "center" | "right";

export type GhostTypeCaret = "bar" | "block" | "underscore";

export type GhostTypeClear = "select" | "backspace";

export type GhostTypeStream = "word" | "char";

export type GhostTypeTag = "h1" | "h2" | "h3" | "h4" | "p" | "div" | "span";

export interface GhostTypeProps {
  text?: string;
  completions?: string[];
  as?: GhostTypeTag;
  textColor?: string;
  accentColor?: string;
  ghostOpacity?: number;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  lineHeight?: number;
  letterSpacing?: number;
  align?: GhostTypeAlign;
  typeSpeed?: number;
  streamSpeed?: number;
  streamBy?: GhostTypeStream;
  thinkDelay?: number;
  acceptDelay?: number;
  holdDelay?: number;
  clearStyle?: GhostTypeClear;
  caret?: GhostTypeCaret;
  caretBlink?: boolean;
  hint?: boolean;
  hintLabel?: string;
  sweep?: boolean;
  loop?: boolean;
  startOnView?: boolean;
  pauseOnHover?: boolean;
  clickToAccept?: boolean;
  paused?: boolean;
  onAccept?: (completion: string, index: number) => void;
  className?: string;
  style?: CSSProperties;
}

export interface GhostTypeHandle {
  accept: () => void;
  next: () => void;
  restart: () => void;
}

interface Settings {
  text: string;
  completions: string[];
  accentColor: string;
  ghostOpacity: number;
  typeSpeed: number;
  streamSpeed: number;
  streamBy: GhostTypeStream;
  thinkDelay: number;
  acceptDelay: number;
  holdDelay: number;
  clearStyle: GhostTypeClear;
  caret: GhostTypeCaret;
  caretBlink: boolean;
  hint: boolean;
  hintLabel: string;
  sweep: boolean;
  loop: boolean;
  startOnView: boolean;
  pauseOnHover: boolean;
  clickToAccept: boolean;
  paused: boolean;
  reduced: boolean;
  onAccept?: (completion: string, index: number) => void;
}

interface Controller {
  sync: () => void;
  accept: () => void;
  next: () => void;
  restart: () => void;
  destroy: () => void;
}

const DEFAULT_COMPLETIONS = [" with a single prompt.", " for your whole team.", " before your coffee cools."];

const VISUALLY_HIDDEN: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
};

const KEYCAP: CSSProperties = {
  display: "inline-block",
  fontSize: "0.2em",
  fontWeight: 500,
  letterSpacing: 0,
  lineHeight: 1,
  padding: "0.42em 0.68em",
  marginLeft: "1.6em",
  borderRadius: "0.55em",
  verticalAlign: "1.35em",
  whiteSpace: "nowrap",
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const finite = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);

const splitGraphemes = (value: string) => {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    return Array.from(segmenter.segment(value), (part) => part.segment);
  }
  return Array.from(value);
};

const mixCurrent = (percent: number) => `color-mix(in oklab, currentColor ${percent.toFixed(1)}%, transparent)`;

const subscribeToMotion = (notify: () => void) => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
};

const readMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let rgbContext: CanvasRenderingContext2D | null = null;

const toRgb = (value: string) => {
  if (!value || /^rgba?\(/i.test(value)) return value;
  if (!rgbContext) rgbContext = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!rgbContext) return value;
  rgbContext.fillStyle = "#010203";
  rgbContext.fillStyle = value;
  if (String(rgbContext.fillStyle) === "#010203" && value.trim().toLowerCase() !== "#010203") return value;
  rgbContext.clearRect(0, 0, 1, 1);
  rgbContext.fillRect(0, 0, 1, 1);
  const pixel = rgbContext.getImageData(0, 0, 1, 1).data;
  return pixel[3] === 255
    ? `rgb(${pixel[0]}, ${pixel[1]}, ${pixel[2]})`
    : `rgba(${pixel[0]}, ${pixel[1]}, ${pixel[2]}, ${Math.round((pixel[3] / 255) * 1000) / 1000})`;
};

const createGhost = (root: HTMLElement, line: HTMLElement, settingsRef: { current: Settings }): Controller => {
  const doc = root.ownerDocument;
  const view = doc.defaultView ?? window;
  const S = () => settingsRef.current;

  const prefixEl = doc.createElement("span");
  const acceptedEl = doc.createElement("span");
  const caretEl = doc.createElement("span");
  const ghostEl = doc.createElement("span");
  const hintEl = doc.createElement("span");
  acceptedEl.style.borderRadius = "0.08em";
  acceptedEl.style.setProperty("box-decoration-break", "clone");
  acceptedEl.style.setProperty("-webkit-box-decoration-break", "clone");
  caretEl.setAttribute("aria-hidden", "true");
  Object.assign(hintEl.style, KEYCAP);
  hintEl.style.opacity = "0";
  line.replaceChildren(prefixEl, acceptedEl, caretEl, ghostEl, hintEl);

  let gen = 0;
  let timer = 0;
  let skip: (() => void) | null = null;
  let hovering = false;
  let started = false;
  let destroyed = false;
  let scriptKey = "";
  let blink: Animation | null = null;

  const grid = line.parentElement;

  const fit = () => {
    if (!grid) return;
    grid.style.width = "";
    const box = grid.getBoundingClientRect();
    const range = doc.createRange();
    let widest = 0;
    for (const child of Array.from(grid.children)) {
      if (child === line) continue;
      range.selectNodeContents(child);
      for (const rect of Array.from(range.getClientRects())) widest = Math.max(widest, rect.right - box.left);
    }
    range.detach();
    if (widest > 0) grid.style.width = `${Math.ceil(widest) + 1}px`;
  };

  const held = (dwell: boolean) => {
    const s = S();
    return s.paused || (dwell && s.pauseOnHover && hovering);
  };

  const resolved = () => {
    const ink = toRgb(view.getComputedStyle(line).color);
    const match = ink.match(/[\d.]+/g);
    const r = match ? Number(match[0]) : 255;
    const g = match ? Number(match[1]) : 255;
    const b = match ? Number(match[2]) : 255;
    const a = match && match.length > 3 ? Number(match[3]) : 1;
    const ghost = clamp(finite(S().ghostOpacity, 0.38), 0, 1) * a;
    return { ink: `rgba(${r}, ${g}, ${b}, ${a})`, ghost: `rgba(${r}, ${g}, ${b}, ${ghost.toFixed(3)})` };
  };

  let caretOpacity = 1;

  const styleCaret = () => {
    const s = S();
    const c = caretEl.style;
    c.display = "inline-block";
    c.background = s.accentColor || "#8B5CF6";
    c.position = "relative";
    if (s.caret === "block") {
      c.width = "0.5em";
      c.height = "0.9em";
      c.verticalAlign = "-0.12em";
      c.marginRight = "-0.5em";
      c.borderRadius = "0.06em";
      caretOpacity = 0.55;
    } else if (s.caret === "underscore") {
      c.width = "0.5em";
      c.height = "0.07em";
      c.verticalAlign = "-0.1em";
      c.marginRight = "-0.5em";
      c.borderRadius = "0.04em";
      caretOpacity = 1;
    } else {
      c.width = "max(2px, 0.05em)";
      c.height = "0.92em";
      c.verticalAlign = "-0.14em";
      c.marginLeft = "0.02em";
      c.marginRight = "calc(-1 * max(2px, 0.05em) - 0.02em)";
      c.borderRadius = "1px";
      caretOpacity = 1;
    }
    c.opacity = String(caretOpacity);
    if (blink) {
      blink.cancel();
      blink = null;
    }
  };

  const styleHint = () => {
    const s = S();
    hintEl.textContent = s.hintLabel || "Tab";
    hintEl.style.background = mixCurrent(9);
    hintEl.style.color = mixCurrent(58);
  };

  const caretState = (state: "solid" | "blink" | "hidden") => {
    if (!blink) {
      const o = caretOpacity;
      blink = caretEl.animate(
        [
          { opacity: o, offset: 0 },
          { opacity: o, offset: 0.46 },
          { opacity: 0, offset: 0.54 },
          { opacity: 0, offset: 0.94 },
          { opacity: o, offset: 1 },
        ],
        { duration: 1060, iterations: Infinity, easing: "ease-in-out" },
      );
      blink.cancel();
    }
    caretEl.style.visibility = state === "hidden" ? "hidden" : "visible";
    if (state === "blink" && S().caretBlink && !S().reduced) {
      blink.currentTime = 0;
      blink.play();
    } else {
      blink.cancel();
    }
  };

  const sleep = (ms: number, g: number, skippable = false, dwell = false) =>
    new Promise<void>((resolve) => {
      let remaining = Math.max(0, ms);
      let last = performance.now();
      const finish = () => {
        if (timer) view.clearTimeout(timer);
        timer = 0;
        if (skippable) skip = null;
        resolve();
      };
      if (skippable) skip = finish;
      const tick = () => {
        timer = 0;
        if (g !== gen || destroyed) return;
        const now = performance.now();
        if (!held(dwell)) remaining -= now - last;
        last = now;
        if (remaining <= 0) finish();
        else timer = view.setTimeout(tick, held(dwell) ? 120 : remaining);
      };
      timer = view.setTimeout(tick, remaining);
    });

  const showHint = () => {
    if (!S().hint) return;
    styleHint();
    hintEl.getAnimations().forEach((a) => a.cancel());
    hintEl.animate([{ opacity: 0, transform: "translateY(0.25em)" }, { opacity: 1, transform: "translateY(0)" }], {
      duration: 260,
      easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      fill: "forwards",
    });
  };

  const hideHint = (press: boolean) => {
    const accent = S().accentColor || "#8B5CF6";
    if (press && S().hint) {
      hintEl.getAnimations().forEach((a) => a.cancel());
      hintEl.style.opacity = "1";
      hintEl.animate(
        [
          { transform: "scale(1)", background: mixCurrent(9) },
          { transform: "scale(0.9)", background: accent, color: "#fff", offset: 0.4 },
          { transform: "scale(1)", opacity: 0 },
        ],
        { duration: 340, easing: "ease-out" },
      );
      hintEl.style.opacity = "0";
    } else {
      hintEl.getAnimations().forEach((a) => a.cancel());
      hintEl.style.opacity = "0";
    }
  };

  const streamGhost = async (completion: string, g: number) => {
    const s = S();
    ghostEl.replaceChildren();
    ghostEl.style.color = resolved().ghost;
    const tokens = s.streamBy === "char" ? splitGraphemes(completion) : (completion.match(/\s*\S+\s*/g) ?? [completion]);
    const delay = clamp(finite(s.streamSpeed, 70), 0, 2000) / (s.streamBy === "char" ? 3 : 1);
    caretState("solid");
    for (const token of tokens) {
      if (g !== gen) return;
      const span = doc.createElement("span");
      span.textContent = token;
      ghostEl.appendChild(span);
      span.animate([{ opacity: 0, filter: "blur(0.1em)" }, { opacity: 1, filter: "blur(0)" }], {
        duration: 300,
        easing: "cubic-bezier(0.2, 0.7, 0.2, 1)",
      });
      await sleep(delay, g);
    }
    caretState("blink");
    showHint();
  };

  const accept = async (completion: string, index: number, g: number) => {
    const s = S();
    hideHint(true);
    await sleep(110, g);
    if (g !== gen) return;
    const chars = splitGraphemes(ghostEl.textContent ?? completion);
    ghostEl.replaceChildren();
    const holder = doc.createElement("span");
    acceptedEl.appendChild(holder);
    const { ink, ghost } = resolved();
    const accent = s.accentColor || "#8B5CF6";
    const stagger = 16;
    chars.forEach((char, i) => {
      const c = doc.createElement("span");
      c.textContent = char;
      holder.appendChild(c);
      if (s.sweep) {
        c.animate(
          [{ color: ghost }, { color: accent, offset: 0.28 }, { color: ink }],
          { duration: 680, delay: i * stagger, easing: "ease-out", fill: "backwards" },
        );
      } else {
        c.animate([{ color: ghost }, { color: ink }], { duration: 260, delay: i * 6, easing: "ease-out", fill: "backwards" });
      }
    });
    S().onAccept?.(completion, index);
    await sleep(chars.length * (s.sweep ? stagger : 6) + (s.sweep ? 700 : 280), g);
    if (g !== gen) return;
    holder.replaceWith(doc.createTextNode(holder.textContent ?? ""));
    acceptedEl.normalize();
  };

  const clear = async (g: number) => {
    const s = S();
    if (s.clearStyle === "backspace") {
      caretState("solid");
      const parts = splitGraphemes(acceptedEl.textContent ?? "");
      const step = Math.max(8, clamp(finite(s.typeSpeed, 45), 5, 1000) * 0.35);
      while (parts.length > 0) {
        if (g !== gen) return;
        parts.pop();
        acceptedEl.textContent = parts.join("");
        await sleep(step, g);
      }
      caretState("blink");
      return;
    }
    const accent = s.accentColor || "#8B5CF6";
    acceptedEl.style.background = `color-mix(in oklab, ${accent} 30%, transparent)`;
    caretState("hidden");
    await sleep(420, g);
    if (g !== gen) return;
    acceptedEl.textContent = "";
    acceptedEl.style.background = "";
    caretState("blink");
  };

  const renderStatic = () => {
    const s = S();
    prefixEl.textContent = s.text;
    acceptedEl.textContent = s.completions[0] ?? "";
    ghostEl.replaceChildren();
    hintEl.style.opacity = "0";
    caretState("hidden");
  };

  const run = async (g: number) => {
    const s = S();
    styleCaret();
    styleHint();
    if (s.reduced) {
      renderStatic();
      return;
    }
    prefixEl.textContent = "";
    acceptedEl.textContent = "";
    acceptedEl.style.background = "";
    ghostEl.replaceChildren();
    hideHint(false);
    caretState("solid");
    for (const char of splitGraphemes(s.text)) {
      if (g !== gen) return;
      prefixEl.textContent += char;
      const base = clamp(finite(S().typeSpeed, 45), 5, 1000);
      await sleep(base * (0.6 + Math.random() * 0.8) + (/[\s.,!?]/.test(char) ? base * 0.8 : 0), g);
    }
    caretState("blink");
    let index = 0;
    for (;;) {
      const list = S().completions;
      if (g !== gen || list.length === 0) return;
      const completion = list[index % list.length];
      await sleep(clamp(finite(S().thinkDelay, 600), 0, 20000), g, false, true);
      if (g !== gen) return;
      await streamGhost(completion, g);
      if (g !== gen) return;
      await sleep(clamp(finite(S().acceptDelay, 1200), 0, 60000), g, true, true);
      if (g !== gen) return;
      await accept(completion, index % list.length, g);
      if (g !== gen) return;
      if (!S().loop && index >= list.length - 1) {
        caretState("blink");
        return;
      }
      await sleep(clamp(finite(S().holdDelay, 1800), 0, 60000), g, true, true);
      if (g !== gen) return;
      await clear(g);
      index += 1;
    }
  };

  const start = () => {
    gen += 1;
    if (timer) view.clearTimeout(timer);
    timer = 0;
    skip = null;
    started = true;
    void run(gen);
  };

  const onEnter = (event: PointerEvent) => {
    if (event.pointerType === "mouse") hovering = true;
  };

  const onLeave = () => {
    hovering = false;
  };

  const onClick = () => {
    if (!S().clickToAccept || !skip) return;
    skip();
  };

  root.addEventListener("pointerenter", onEnter);
  root.addEventListener("pointerleave", onLeave);
  root.addEventListener("click", onClick);
  let lastWidth = -1;
  const resizer = new ResizeObserver(() => {
    const width = root.clientWidth;
    if (Math.abs(width - lastWidth) < 0.5) return;
    lastWidth = width;
    fit();
  });
  resizer.observe(root);
  if (doc.fonts && doc.fonts.ready) {
    void doc.fonts.ready.then(() => {
      if (!destroyed) fit();
    });
  }
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting && !started) start();
    },
    { threshold: 0.25 },
  );

  const keyOf = () => {
    const s = S();
    return `${s.text}\u0000${s.completions.join("\u0001")}\u0000${s.reduced}`;
  };

  scriptKey = keyOf();
  styleCaret();
  styleHint();
  fit();
  if (S().startOnView && !S().reduced) {
    prefixEl.textContent = "";
    caretState("blink");
    observer.observe(root);
  } else start();

  return {
    sync: () => {
      styleCaret();
      styleHint();
      fit();
      const key = keyOf();
      if (key !== scriptKey) {
        scriptKey = key;
        if (started || S().reduced) start();
      }
    },
    accept: () => skip?.(),
    next: () => skip?.(),
    restart: () => start(),
    destroy: () => {
      destroyed = true;
      gen += 1;
      if (timer) view.clearTimeout(timer);
      blink?.cancel();
      observer.disconnect();
      resizer.disconnect();
      if (grid) grid.style.width = "";
      root.removeEventListener("pointerenter", onEnter);
      root.removeEventListener("pointerleave", onLeave);
      root.removeEventListener("click", onClick);
      line.replaceChildren();
    },
  };
};

export const GhostType = forwardRef<GhostTypeHandle, GhostTypeProps>(function GhostType(
  {
    text = "Build anything",
    completions = DEFAULT_COMPLETIONS,
    as = "h2",
    textColor,
    accentColor = "#8B5CF6",
    ghostOpacity = 0.38,
    fontFamily,
    fontSize,
    fontWeight,
    lineHeight,
    letterSpacing,
    align = "center",
    typeSpeed = 45,
    streamSpeed = 70,
    streamBy = "word",
    thinkDelay = 600,
    acceptDelay = 1200,
    holdDelay = 1800,
    clearStyle = "select",
    caret = "bar",
    caretBlink = true,
    hint = true,
    hintLabel = "Tab",
    sweep = true,
    loop = true,
    startOnView = true,
    pauseOnHover = true,
    clickToAccept = true,
    paused = false,
    onAccept,
    className,
    style,
  },
  ref,
) {
  const rootRef = useRef<HTMLElement>(null);
  const lineRef = useRef<HTMLSpanElement>(null);
  const controllerRef = useRef<Controller | null>(null);
  const reduced = useSyncExternalStore(subscribeToMotion, readMotion, () => false);
  const list = Array.isArray(completions) ? completions : [];

  const settings: Settings = {
    text,
    completions: list,
    accentColor,
    ghostOpacity,
    typeSpeed,
    streamSpeed,
    streamBy,
    thinkDelay,
    acceptDelay,
    holdDelay,
    clearStyle,
    caret,
    caretBlink,
    hint,
    hintLabel,
    sweep,
    loop,
    startOnView,
    pauseOnHover,
    clickToAccept,
    paused,
    reduced,
    onAccept,
  };
  const settingsRef = useRef(settings);

  useEffect(() => {
    settingsRef.current = settings;
    controllerRef.current?.sync();
  });

  useEffect(() => {
    const root = rootRef.current;
    const line = lineRef.current;
    if (!root || !line) return;
    const controller = createGhost(root, line, settingsRef);
    controllerRef.current = controller;
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      accept: () => controllerRef.current?.accept(),
      next: () => controllerRef.current?.next(),
      restart: () => controllerRef.current?.restart(),
    }),
    [],
  );

  const Tag = as as unknown as ComponentType<{
    ref?: Ref<HTMLElement>;
    className?: string;
    style?: CSSProperties;
    children?: ReactNode;
  }>;

  return (
    <Tag
      ref={rootRef}
      className={["ghost-type", className].filter(Boolean).join(" ")}
      style={{
        textAlign: align,
        color: textColor && textColor.toLowerCase() !== "currentcolor" ? textColor : undefined,
        fontFamily: fontFamily && fontFamily !== "inherit" ? fontFamily : undefined,
        fontSize,
        fontWeight,
        lineHeight,
        letterSpacing: letterSpacing === undefined ? undefined : `${letterSpacing}em`,
        ...style,
      }}
    >
      <span style={VISUALLY_HIDDEN}>{`${text}${list[0] ?? ""}`}</span>
      <span aria-hidden="true" style={{ display: "inline-grid", maxWidth: "100%", textAlign: "left", verticalAlign: "top" }}>
        {(list.length > 0 ? list : [""]).map((completion, index) => (
          <span key={index} style={{ gridArea: "1 / 1", visibility: "hidden", whiteSpace: "pre-wrap" }}>
            {text}
            {completion}
            {hint && <span style={KEYCAP}>{hintLabel}</span>}
          </span>
        ))}
        <span ref={lineRef} style={{ gridArea: "1 / 1", whiteSpace: "pre-wrap" }} />
      </span>
    </Tag>
  );
});

GhostType.displayName = "GhostType";

export default GhostType;
