import { lazy } from "react";
import StyleIcon from "@mui/icons-material/Style";
import type { FrontendPluginFactory } from "@agileplanner/plugin-sdk";

/**
 * Must match the backend plugin's `IAgilePlannerPlugin.Name`
 * (`PlanningPokerPlugin.PluginName`) - it is the key the per-project plugin switch stores in
 * `Project.DisabledPlugins`, which replaced the old core `EnablePoker` feature flag.
 */
// i18n-exempt: the backend plugin's name, which is stored data rather than a label
export const PLANNING_POKER_PLUGIN = "Planning poker";

/**
 * The planning-poker feature's frontend plugin: it owns the "Poker" project-nav entry (and the
 * route it points at), contributed through the navItems slot rather than hardcoded in the app
 * shell. Visibility follows the project's plugin switch - turning "Planning poker" off for a
 * project hides the menu item, and the backend refuses its endpoints for the same reason.
 */
const planningPokerPlugin: FrontendPluginFactory = (host) => ({
  key: "planningpoker",
  // The page behind the nav item below. Lazy so poker's bundle only loads for a project
  // that actually opens it, which is what core's route did before this moved.
  routes: [{ path: "/poker", Component: lazy(() => import("./PokerPage")) }],
  navItems: [
    {
      // A function, so the menu follows a change of language.
      label: () => host.t("nav.label"),
      icon: <StyleIcon fontSize="small" />,
      path: "/poker",
      // Where Poker has always sat: between Reports (70) and Test plans (90).
      order: 80,
      isVisible: (project) =>
        !(project.disabledPlugins ?? []).some(
          (name) => name.trim().toLowerCase() === PLANNING_POKER_PLUGIN.toLowerCase(),
        ),
    },
  ],
});

export default planningPokerPlugin;
