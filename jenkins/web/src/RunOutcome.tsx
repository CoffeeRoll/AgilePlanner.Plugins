import { Link } from "@mui/material";
import { apiMessageText, Trans, useTranslation } from "@agileplanner/plugin-sdk";
import type { PipelineRunResultDto } from "./pipelineTypes";

/**
 * What triggering a run reported, with a link to the build when there is one. Shared by the
 * editor's Run button and the pipeline list, which said it the same way with a different link.
 *
 * The message is the server's sentence, so it rides into the catalog's sentence as a tag's
 * children rather than as markup: text that happens to look like a tag stays text.
 */
export function RunOutcome({
  result,
  linkKey,
}: {
  result: PipelineRunResultDto;
  linkKey: "trigger.resultOpenJenkins" | "trigger.resultOpenCi";
}) {
  const { t } = useTranslation();
  const message = result.messageCoded
    ? apiMessageText(result.messageCoded)
    : result.message ?? (result.started ? t("trigger.queued") : t("trigger.failed"));

  if (!result.url) {
    return <span>{message}</span>;
  }
  return (
    <span>
      <Trans
        i18nKey={linkKey}
        components={{
          message: <span>{message}</span>,
          a: <Link href={result.url} target="_blank" rel="noopener" color="inherit" underline="always" />,
        }}
      />
    </span>
  );
}
