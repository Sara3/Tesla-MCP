/**
 * Human-readable titles and MCP behaviour annotations for every tool.
 *
 * Annotations are hints that let MCP clients decide how much confirmation a
 * tool needs (see https://modelcontextprotocol.io/specification/2025-06-18/server/tools).
 * Both the stdio server (index.ts) and the HTTP server (httpServer.ts) apply
 * these through `withToolMeta`, so the two transports describe tools the same way.
 */

export interface ToolAnnotations {
    title: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
}

export interface ToolMeta {
    title: string;
    annotations: ToolAnnotations;
}

function meta(title: string, opts: Omit<ToolAnnotations, "title">): ToolMeta {
    return { title, annotations: { title, ...opts } };
}

// Every Tesla call reaches Tesla's cloud and the car itself, so openWorldHint is true.
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

export const TOOL_META: Record<string, ToolMeta> = {
    list_vehicles: meta("List vehicles", READ),
    refresh_vehicles: meta("Refresh vehicle list", READ),
    debug_vehicles: meta("Show vehicle debug info", READ),
    get_vehicle_location: meta("Get vehicle location", READ),
    get_battery_status: meta("Get battery status", READ),
    get_climate_status: meta("Get climate status", READ),
    get_vehicle_status: meta("Get lock, door and window status", READ),
    nearby_charging: meta("Find nearby chargers", READ),
    // Waking the car changes its state (drains a little battery) but is safe to repeat.
    wake_up: meta("Wake vehicle", { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }),
    // Optional Twilio tools (HTTP mode only, off unless explicitly enabled).
    get_recent_texts: meta("Read recent inbound texts", READ),
    send_text: meta("Send a text message", { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }),
};

/** Attach title + annotations to a tool definition. Throws for tools missing from TOOL_META so new tools can't ship unannotated. */
export function withToolMeta<T extends { name: string }>(tool: T): T & ToolMeta {
    const m = TOOL_META[tool.name];
    if (!m) throw new Error(`Tool "${tool.name}" has no entry in TOOL_META`);
    return { ...tool, ...m };
}

/** Escape text for safe interpolation into HTML. */
export function escapeHtml(value: unknown): string {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}
