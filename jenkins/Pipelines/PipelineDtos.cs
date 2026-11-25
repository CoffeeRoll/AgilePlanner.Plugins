using AgilePlanner.Dtos;
using System;

namespace AgilePlanner.Plugins.Jenkins.Pipelines
{
    /// <summary>
    /// A CI/CD pipeline definition (Jenkinsfile), linked via the reference graph to
    /// the Jenkins job that runs it and the repo/work it builds. Owned by the Pipelines plugin -
    /// the JSON shape is the frontend contract, unchanged from when core served it.
    /// </summary>
    public class PipelineDto
    {
        public long Id { get; set; }
        public long ProjectId { get; set; }
        public int Number { get; set; }

        /// <summary>
        /// Display ref, e.g. "PL-3".
        /// </summary>
        public string RefCode { get; set; } = string.Empty;

        public string Name { get; set; } = string.Empty;
        public string Definition { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; }
        public DateTime UpdatedAt { get; set; }
        public string CreatedByName { get; set; } = string.Empty;

        // ---- linked-CI summary (enriched on LIST responses from the pipeline's own CI job) ----
        // Pipelines run externally, so this is the last-synced status of the pipeline's provisioned
        // job. Null when the pipeline has never been run / never synced.

        /// <summary>
        /// The job's last status ("success", "failure", "building", ...).
        /// </summary>
        public string? LastRunStatus { get; set; }

        /// <summary>
        /// The job's browser URL, for "Open in CI".
        /// </summary>
        public string? LastRunUrl { get; set; }

        /// <summary>
        /// The pipeline's own CI job, as opposed to a particular build of it. The run
        /// endpoints read the Workflow API relative to this.
        /// </summary>
        public string? JobUrl { get; set; }

        /// <summary>
        /// When that CI status was last synced from the provider.
        /// </summary>
        public DateTime? LastRunSyncedAt { get; set; }
    }

    public class CreatePipelineDto
    {
        public long ProjectId { get; set; }
        public required string Name { get; set; }
        public string? Definition { get; set; }
    }

    public class UpdatePipelineDto
    {
        public required string Name { get; set; }
        public string Definition { get; set; } = string.Empty;
    }

    /// <summary>
    /// Whether Jenkins reports builds back to this deployment (see BuildNotices). The pipelines
    /// pages poll Jenkins less often when it does and the project's live stream is open.
    /// </summary>
    public class BuildNoticesStatusDto
    {
        public bool Enabled { get; set; }
    }

    /// <summary>
    /// Outcome of triggering a pipeline run.
    /// </summary>
    public class PipelineRunResultDto
    {
        public bool Started { get; set; }

        /// <summary>
        /// What the run reported, in English.
        /// </summary>
        public string? Message { get; set; }

        /// <summary>
        /// <see cref="Message"/> with its code, for the reader's language. Beside the English rather
        /// than instead of it, so a frontend from before the code keeps working.
        /// </summary>
        public MessageDto? MessageCoded { get; set; }

        public string? Url { get; set; }
    }

    /// <summary>
    /// A reusable pipeline stage from the project's stage library.
    /// </summary>
    public class StageTemplateDto
    {
        public long Id { get; set; }
        public long ProjectId { get; set; }
        public int Number { get; set; }

        /// <summary>
        /// Display ref, e.g. "ST-2" - also the link marker used in Jenkinsfiles.
        /// </summary>
        public string RefCode { get; set; } = string.Empty;

        public string Name { get; set; } = string.Empty;

        /// <summary>
        /// Steps as JSON ([{"type":"sh","text":"..."}, ...]); opaque to the server.
        /// </summary>
        public string StepsJson { get; set; } = "[]";

        /// <summary>
        /// Number of pipelines whose Jenkinsfile references this stage (its "// shared:
        /// ST-n" marker). Informational - the link is a copy-with-back-link, not a hard dependency.
        /// Enriched on LIST responses.
        /// </summary>
        public int UsedByPipelineCount { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime UpdatedAt { get; set; }
        public string CreatedByName { get; set; } = string.Empty;
    }

    public class CreateStageTemplateDto
    {
        public long ProjectId { get; set; }
        public required string Name { get; set; }
        public required string StepsJson { get; set; }
    }

    public class UpdateStageTemplateDto
    {
        public required string Name { get; set; }
        public required string StepsJson { get; set; }
    }
}
