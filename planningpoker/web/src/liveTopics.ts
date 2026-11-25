/**
 * How this plugin's live notices are named (AgilePlanner Specs/SSE.md). The name is the plugin's
 * as its backend declares it (PlanningPokerPlugin.PluginName), which the host puts on every notice
 * the plugin sends; the topic is the one PlanningPokerService sends on every change to a room,
 * with the room's id.
 */
export const PLUGIN_NAME = "Planning poker"; // i18n-exempt: an identifier the host matches notices on, not text a reader sees
export const SESSION_TOPIC = "session";
