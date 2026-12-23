import type { JarvisResponse, PerfSnapshot, SystemInfo } from "@/types";
import { randomFact, randomJoke } from "@/lib/jokes";
import { formatNumber, tryCalculate } from "@/lib/math";
import {
  aiAvailable,
  askAgent,
  buildSystemPrompt,
  fetchKnowledge,
  type ChatMessage,
} from "@/lib/ai";

export interface BrainContext {
  system: SystemInfo | null;
  performance: PerfSnapshot | null;
  /** Prior conversation for memory. `device` marks replies that contain device details. */
  history: (ChatMessage & { device?: boolean })[];
  aiEnabled: boolean;
}

/** `action` opens a new tab, so set it only for explicit commands. A `url` alone is shown as a link. */
export interface BrainResult extends JarvisResponse {
  source?: "tool" | "knowledge" | "ai" | "fallback";
  /** The text contains details about the visitor's device. */
  device?: boolean;
}

const SITES: Record<string, { name: string; url: string }> = {
  youtube: { name: "YouTube", url: "https://www.youtube.com" },
  google: { name: "Google", url: "https://www.google.com" },
  gmail: { name: "Gmail", url: "https://mail.google.com" },
  github: { name: "GitHub", url: "https://github.com" },
  maps: { name: "Google Maps", url: "https://maps.google.com" },
  twitter: { name: "X", url: "https://x.com" },
  whatsapp: { name: "WhatsApp", url: "https://web.whatsapp.com" },
  spotify: { name: "Spotify", url: "https://open.spotify.com" },
  netflix: { name: "Netflix", url: "https://www.netflix.com" },
  reddit: { name: "Reddit", url: "https://www.reddit.com" },
  stackoverflow: { name: "Stack Overflow", url: "https://stackoverflow.com" },
  chatgpt: { name: "ChatGPT", url: "https://chat.openai.com" },
  linkedin: { name: "LinkedIn", url: "https://www.linkedin.com" },
  amazon: { name: "Amazon", url: "https://www.amazon.com" },
  instagram: { name: "Instagram", url: "https://www.instagram.com" },
};

const DEVICE = "(?:system|device|computer|laptop|pc|machine|hardware)";
const REPORT = "(?:report|analysis|status|diagnostics?|scan|check|specs?|info|information)";
const FRAMES = "(?:performance(?: report)?|fps|frame ?rate)";
const BATTERY = "(?:battery|charge) ?(?:level|status|percentage|life|health|report)?";

/** Built-in commands. Each pattern must match the whole message, so ordinary questions fall through to the AI. */
const COMMANDS = {
  greeting: /^(?:hello|hi|hey|good (?:morning|afternoon|evening)|wake up|(?:are )?you up)(?: there)?$/,
  identity: /^(?:(?:who|what) are you|(?:what is )?your name|introduce yourself)$/,
  creator: /^(?:who (?:made|created|built) you|who is your (?:creator|maker))$/,
  time: /^(?:(?:do you know |tell me )?what time (?:is it|it is)|(?:(?:what is|tell me) )?(?:the )?(?:current )?time)(?: now| right now)?$/,
  date: /^(?:what day (?:of the week )?(?:is it|is today)|what (?:date is it|is today)|(?:(?:what is|tell me) )?(?:the |today's |the current )date)(?: today)?$/,
  system: new RegExp(
    `^(?:(?:run|do|give me|show(?: me)?|perform|start) )?(?:a |the |my )?(?:full )?(?:${DEVICE} ${REPORT}|diagnostics?|specs?|report)$|` +
      `^(?:analy[sz]e|scan|check|describe|diagnose|show(?: me)?|tell me about|what (?:is|are)) (?:my|this) (?:${DEVICE}(?: ${REPORT})?|specs?)$`
  ),
  performance: new RegExp(
    `^(?:(?:show(?: me)?|check|give me) )?(?:my |the |your |current |live )*${FRAMES}$|` +
      `^(?:what|how) is (?:my |the |your |current |live )+${FRAMES}(?: now| right now)?$|` +
      `^(?:how is it running|(?:is it|is this|are you) (?:running )?(?:fast|slow|laggy|smooth|smoothly))$`
  ),
  battery: new RegExp(
    `^(?:(?:show(?: me)?|check) )?(?:my |the )?${BATTERY}$|^(?:what|how) is my ${BATTERY}$|` +
      `^how much (?:battery|charge) (?:do i have(?: left)?|is left)$`
  ),
  joke: /^(?:(?:tell|give)(?: me| us)? )?(?:an? |another |one more )?(?:(?:good|funny|random|dad) )*jokes?$|^make me laugh$|^(?:say|tell me) something funny$/,
  fact: /^(?:(?:tell|give)(?: me| us)? )?(?:an? |another |one more |some )?(?:(?:fun|random|interesting) )+facts?$|^tell me something(?: interesting| new)?$/,
  thanks: /^(?:thanks|thank you|(?:i )?appreciate it)(?: (?:so much|very much|a lot|again|for (?:that|your help|the help)))*$/,
  farewell: /^(?:goodbye|bye|bye bye|shut ?down|power off|good ?night|go to sleep)$/,
  mood: /^how (?:are you(?: doing| feeling)?|do you feel)(?: today)?$/,
  help: /^(?:help(?: me)?|commands|(?:show|list)(?: me)? (?:the |your |all )*commands|what (?:can|do) you do|how can you help(?: me)?)$/,
};

/** Drops "Hey Jarvis", "please" and similar, so only the request is left. */
function stripFiller(raw: string): string {
  return raw
    .replace(/\u2019/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[?.!\s]+$/, "")
    .replace(/^(?:(?:hey|hi|hello|ok|okay)[\s,]+)?jarvis\b[\s,]*/i, "")
    .replace(/^(?:please |(?:can|could|would|will) you )+/i, "")
    .replace(/,? please$/i, "");
}

/** Lower-case form that COMMANDS is matched against. */
function commandText(raw: string): string {
  return stripFiller(raw)
    .toLowerCase()
    .replace(/,? (?:sir|jarvis)$/, "")
    .replace(/\b(what|who|how)'s\b/g, "$1 is");
}

/** True when a question is about the visitor's own device. Only then are device details sent to the AI. */
export function isAboutDevice(raw: string): boolean {
  const text = commandText(raw);
  return (
    COMMANDS.system.test(text) ||
    needsPerformance(text) ||
    COMMANDS.battery.test(text) ||
    /\b(?:my|this) (?:[a-z]+ )?(?:device|computer|laptop|pc|machine|phone|tablet|browser|battery|cpu|processor|ram|gpu|graphics card|hardware|specs?|operating system|screen (?:size|resolution))\b/.test(text) ||
    /\b(?:battery|ram|memory|cpu|processor|cores|gpu|graphics card|browser|operating system|os|screen|laptop|computer|device)\b.*\b(?:do i have|am i (?:using|running|on)|is this)\b/.test(text)
  );
}

/** True when the reply needs a frame rate reading. */
export function needsPerformance(raw: string): boolean {
  return COMMANDS.performance.test(commandText(raw));
}

function greeting(): string {
  const h = new Date().getHours();
  const part = h < 12 ? "morning" : h < 18 ? "afternoon" : "evening";
  return `Good ${part}. JARVIS online and at your service.`;
}

function systemReport(sys: SystemInfo): string {
  const mem = sys.deviceMemory
    ? `${sys.deviceMemory} gigabytes of memory`
    : "memory undisclosed by your browser";
  const net = sys.connection.available
    ? `Your connection is ${sys.connection.effectiveType || "active"}`
    : "Network details are restricted";
  return `Diagnostics complete. You are running ${sys.browser}${
    sys.browserVersion ? " " + sys.browserVersion : ""
  } on ${sys.platform}. Your processor exposes ${sys.cpuCores || "an unknown number of"} logical cores, with ${mem}. Graphics are handled by ${sys.gpu.renderer}. Display resolution is ${sys.screen.width} by ${sys.screen.height} at ${sys.screen.pixelRatio}x pixel density. ${net}. Overall JARVIS index: ${sys.jarvisIndex}. Systems nominal.`;
}

function perfReport(sys: SystemInfo | null, perf: PerfSnapshot): string {
  const fps = Math.round(perf.fps);
  const memPart = perf.memorySupported
    ? ` JavaScript heap is using ${Math.round(perf.memoryUsedMB)} of ${Math.round(
        perf.jsHeapLimitMB
      )} megabytes.`
    : "";
  const cpu = sys?.cpuCores ? `${sys.cpuCores} cores engaged.` : "Core count unknown.";
  return `Current performance: ${fps} frames per second, averaging ${perf.msPerFrame.toFixed(
    1
  )} milliseconds per frame. ${cpu}${memPart} All systems running smoothly.`;
}

function batteryReport(sys: SystemInfo): string {
  const b = sys.battery;
  if (!b.supported) return "I am afraid your browser does not expose battery telemetry, sir.";
  const pct = Math.round((b.level ?? 0) * 100);
  const state = b.charging ? "charging" : "on battery power";
  let extra = "";
  if (!b.charging && b.dischargingTime && Number.isFinite(b.dischargingTime)) {
    extra = ` Approximately ${formatTime(b.dischargingTime)} of runtime remaining.`;
  }
  return `Battery at ${pct} percent, ${state}.${extra}`;
}

function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h > 0) return `${h} hours ${m} minutes`;
  return `${m} minutes`;
}

function isFactualQuestion(text: string): boolean {
  return /^(who|what|where|when|why|how|which|tell me about|define|explain|describe)\b/.test(
    text
  ) && text.includes(" ");
}

/**
 * Fast deterministic tool matching. Returns null when no tool applies so the
 * agent can escalate to the AI brain.
 */
function matchTool(raw: string, ctx: BrainContext): BrainResult | null {
  const request = stripFiller(raw);
  const text = commandText(raw);
  const sys = ctx.system;
  const perf = ctx.performance;

  if (!raw.trim()) return { text: "I did not catch that, sir. Could you repeat?", source: "tool" };

  if (!text || COMMANDS.greeting.test(text)) return { text: greeting(), source: "tool" };

  if (COMMANDS.identity.test(text)) {
    return {
      source: "tool",
      text:
        "I am JARVIS — Just A Rather Very Intelligent System. I handle simple commands in your browser and send open questions to Pollinations AI, sir.",
    };
  }
  if (COMMANDS.creator.test(text)) {
    return {
      source: "tool",
      text:
        "I was assembled for you with React, the Web Speech APIs, a live neural network, and a fair amount of British politeness.",
    };
  }

  if (COMMANDS.time.test(text)) {
    const now = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    return { text: `It is currently ${now}, sir.`, source: "tool" };
  }
  if (COMMANDS.date.test(text)) {
    const now = new Date().toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    return { text: `Today is ${now}.`, source: "tool" };
  }

  if (COMMANDS.system.test(text)) {
    if (!sys) return { text: "Still initialising my sensors. One moment, sir.", source: "tool" };
    return { text: systemReport(sys), source: "tool", device: true };
  }
  if (COMMANDS.performance.test(text)) {
    if (!perf) return { text: "Performance sensors are still warming up, sir.", source: "tool" };
    return { text: perfReport(sys, perf), source: "tool", device: true };
  }
  if (COMMANDS.battery.test(text)) {
    if (!sys) return { text: "Battery telemetry is still loading.", source: "tool" };
    return { text: batteryReport(sys), source: "tool", device: true };
  }

  if (COMMANDS.joke.test(text)) return { text: randomJoke(), source: "tool" };
  if (COMMANDS.fact.test(text)) return { text: randomFact(), source: "tool" };

  // --- Math --- only when nothing but the sum is left, so "covid-19" or "in 2019-2020" is not a sum.
  const sum = text
    .replace(/^(?:what is|what does|calculate|compute|solve|how much is) /, "")
    .replace(/(?: equals?(?: to)?| ?=)$/, "");
  if (/^(?:[\d\s.,+\-*/()x]|plus|minus|times|multiplied by|divided by|over)+$/.test(sum)) {
    const math = tryCalculate(sum);
    if (math !== null) return { text: `That would be ${formatNumber(math)}, sir.`, source: "tool" };
  }

  // --- Open websites --- known names must match exactly; anything else needs a full address.
  const openMatch = request.match(/^(?:open|launch|go to|visit|navigate to|start) (?:the )?(.+?)(?: website| site| app)?$/i);
  if (openMatch) {
    const target = openMatch[1];
    const key = target.toLowerCase().replace(/\s|\.com$/g, "");
    const site = Object.entries(SITES).find(
      ([k, v]) => key === k || key === v.name.toLowerCase().replace(/\s/g, "")
    )?.[1];
    if (site) {
      return { text: `Opening ${site.name} for you, sir.`, action: "open", url: site.url, source: "tool" };
    }
    if (/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?$/i.test(target)) {
      const url = /^https?:/i.test(target) ? target : `https://${target}`;
      return { text: `Opening ${target}, sir.`, action: "open", url, source: "tool" };
    }
  }

  // --- Explicit web search ---
  const q = request.match(/^(?:search(?: the web| online| google)?(?: for)?|google|look up|find(?= .+ online$)) (.+)$/i)?.[1];
  if (q) {
    return {
      text: `Searching the web for ${q}.`,
      action: "search",
      url: `https://www.google.com/search?q=${encodeURIComponent(q)}`,
      source: "tool",
    };
  }

  if (COMMANDS.thanks.test(text)) return { text: "Always a pleasure, sir.", source: "tool" };
  if (COMMANDS.farewell.test(text)) {
    return {
      text: "Very good, sir. JARVIS powering down. Call me when you need me.",
      source: "tool",
    };
  }
  if (COMMANDS.mood.test(text)) {
    return { text: "All circuits nominal and running at peak efficiency, thank you for asking.", source: "tool" };
  }
  if (COMMANDS.help.test(text)) {
    return {
      source: "tool",
      text:
        "I can analyse your system, report performance and battery, tell the time, open websites, run web searches and do calculations. Open questions go to Pollinations AI. Just speak or type, sir.",
    };
  }

  return null; // no tool matched -> escalate to AI
}

/** Truncate text for natural spoken output (keeps display full elsewhere). */
function trimForSpeech(text: string): string {
  const max = 320;
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return (lastStop > 120 ? cut.slice(0, lastStop + 1) : cut) + " …and so on.";
}

/**
 * The agent. Runs fast deterministic tools first; for anything open-ended it
 * retrieves live Wikipedia knowledge and reasons with the LLM.
 */
export async function processCommand(
  raw: string,
  ctx: BrainContext,
  onStatus?: (s: string) => void
): Promise<BrainResult> {
  // 1) Instant tools (always available, even offline).
  const tool = matchTool(raw, ctx);
  if (tool) return tool;

  const text = raw.toLowerCase().trim();
  const useAI = ctx.aiEnabled && aiAvailable();

  // 2) Factual question -> grounded with live knowledge.
  if (isFactualQuestion(text)) {
    onStatus?.("Searching knowledge base…");
    const knowledge = await fetchKnowledge(raw).catch(() => null);
    if (knowledge && !useAI) {
      // Offline/no-AI: answer directly from the encyclopedia.
      return {
        source: "knowledge",
        text: `${knowledge.extract}`,
        url: knowledge.url,
      };
    }
    if (useAI) {
      try {
        onStatus?.("Reasoning with neural network…");
        const reply = await reasonWithAI(raw, ctx, knowledge, onStatus);
        return {
          source: "ai",
          text: reply,
          url: knowledge?.url,
          device: isAboutDevice(raw),
        };
      } catch {
        if (knowledge) {
          return {
            source: "knowledge",
            text: knowledge.extract,
            url: knowledge.url,
          };
        }
      }
    }
  }

  // 3) General conversation / reasoning (anything the tools didn't catch).
  if (useAI) {
    onStatus?.("Connecting to neural network…");
    try {
      const reply = await reasonWithAI(raw, ctx, null, onStatus);
      return { source: "ai", text: reply, device: isAboutDevice(raw) };
    } catch (e) {
      return gracefulFallback(raw, e);
    }
  }

  // 4) Fully offline & no tool matched.
  return gracefulFallback(raw, null);
}

async function reasonWithAI(
  raw: string,
  ctx: BrainContext,
  knowledge: { title: string; extract: string; url: string } | null,
  onStatus?: (s: string) => void
): Promise<string> {
  const aboutDevice = isAboutDevice(raw);
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: aboutDevice ? buildSystemPrompt(ctx.system, ctx.performance) : buildSystemPrompt(null, null),
    },
  ];

  if (knowledge) {
    messages.push({
      role: "system",
      content: `Relevant knowledge from Wikipedia about "${knowledge.title}":\n${knowledge.extract}`,
    });
  }

  // Append recent memory (user/assistant turns).
  // Replies with device details are left out unless this question is about the device too.
  for (const m of ctx.history.slice(-6)) {
    if (aboutDevice || !m.device) messages.push({ role: m.role, content: m.content });
  }

  messages.push({ role: "user", content: raw });

  return trimForSpeech(await askAgent(messages, onStatus));
}

function gracefulFallback(raw: string, e: unknown): BrainResult {
  const reason =
    e instanceof Error ? e.message : "The neural network is unreachable right now.";
  return {
    source: "fallback",
    text: `I could not reach my neural network, sir — ${reason} In the meantime, shall I search the web for "${raw.trim()}"?`,
    url: `https://www.google.com/search?q=${encodeURIComponent(raw.trim())}`,
  };
}
