import type { PipelineDto } from "./pipelineTypes";
import type { PipelineStep } from "./jenkinsfile";

/**
 * The extension points this plugin owns, for other plugins to contribute to.
 *
 * These used to be declared in core's plugin contract as `PipelineAction` and
 * `PipelineStepPicker`, which meant the application's own SDK knew what a pipeline was so that
 * one plugin could extend another (Specs/CodeQualityReview.md B2). A slot is now just a string
 * its owner picks, so this file is the entire declaration.
 *
 * Names are prefixed with this plugin's key. The string IS the agreement between two plugins that
 * do not otherwise know each other, so a bare "action" would be a collision waiting to happen.
 *
 * ## Contributing from another plugin
 *
 * ```ts
 * slots: [{ slot: "jenkins:pipeline-step-picker", Component: MyPicker }]
 * ```
 *
 * A contributor in a different package cannot import the context types below without depending on
 * this plugin, so it declares the shape it expects and structural typing does the rest. That
 * duplication is deliberate: the alternative is every contributor taking a dependency on the
 * owner. Treat the shapes below as published, and do not change them without a reason.
 */

/** An action in the pipeline editor's header, e.g. this plugin's own "Run". */
export const PIPELINE_ACTION = "jenkins:pipeline-action";

/** An extra "add step" control per stage in the visual editor, e.g. gitea's "clone repository". */
export const PIPELINE_STEP_PICKER = "jenkins:pipeline-step-picker";

/** Context passed to {@link PIPELINE_ACTION} contributions. */
export interface PipelineActionContext {
  pipeline: PipelineDto;
  canEdit: boolean;
}

/**
 * Context passed to {@link PIPELINE_STEP_PICKER} contributions.
 *
 * `onInsert` appends steps to the stage the picker was rendered in. A contributor that cannot
 * import {@link PipelineStep} should declare it as `{ type: string; text: string }`, which is the
 * part of the shape this plugin promises not to change.
 */
export interface PipelineStepPickerContext {
  projectId: number;
  onInsert: (steps: PipelineStep[]) => void;
}
