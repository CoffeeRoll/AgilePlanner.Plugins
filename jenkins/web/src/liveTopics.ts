/**
 * How this plugin's live notices are named (AgilePlanner Specs/SSE.md). The name is the plugin's as
 * its backend declares it (JenkinsPlugin.Name), which the host puts on every notice it sends; the
 * topic is PipelineLiveTopics.Run, sent when a build starts from here (with the pipeline's id) and
 * when Jenkins reports a build (with no id: it names only the project).
 */
export const PLUGIN_NAME = "Jenkins"; // i18n-exempt: an identifier the host matches notices on, not text a reader sees
export const RUN_TOPIC = "run";
