import { useEffect, useMemo, useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link as MuiLink,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import CallSplitIcon from "@mui/icons-material/CallSplit";
import SourceIcon from "@mui/icons-material/Source";
import {
  apiErrorMessage,
  Trans,
  useGetResourceProvidersQuery,
  useTranslation,
} from "@agileplanner/plugin-sdk";
import { useCreateBranchMutation, useGetRepoBranchesQuery, useGetReposQuery } from "./endpoints";
import {
  cardRef,
} from "@agileplanner/plugin-sdk";
import type { CardSlotContext, FrontendPluginFactory } from "@agileplanner/plugin-sdk";

/**
 * The Jenkins plugin's step-picker slot, named and shaped here rather than imported.
 *
 * Contributing to another plugin's extension point must not mean depending on its package, so the
 * agreement is the slot NAME plus the shape of the context. Both are published in that plugin's
 * `slots.ts`; this is the contributor's half of it.
 */
const JENKINS_PIPELINE_STEP_PICKER = "jenkins:pipeline-step-picker";

interface PipelineStepPickerContext {
  projectId: number;
  onInsert: (steps: { type: string; text: string }[]) => void;
}
import type { RepositoryDto } from "@agileplanner/plugin-sdk";

/** Jira-style default branch name: "AGP-42-fix-login-flow". */
function suggestBranchName(cardReference: string, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug ? `${cardReference}-${slug}` : cardReference;
}

/** Repository + base-branch pickers shared by the two dialogs. */
function RepoBranchFields({
  projectId,
  open,
  repo,
  setRepo,
  branch,
  setBranch,
}: {
  projectId: number;
  open: boolean;
  repo: RepositoryDto | null;
  setRepo: (r: RepositoryDto | null) => void;
  branch: string;
  setBranch: (b: string) => void;
}) {
  const { t } = useTranslation();
  const { data: repos = [], isLoading } = useGetReposQuery(projectId, { skip: !open });
  const giteaRepos = useMemo(() => repos.filter((r) => r.provider === "gitea"), [repos]);
  const { data: branches = [] } = useGetRepoBranchesQuery(
    { projectId, provider: "gitea", repo: repo?.fullName ?? "" },
    { skip: !open || !repo },
  );

  // Default to the first repo, and to each repo's default branch when switching.
  useEffect(() => {
    if (open && !repo && giteaRepos.length > 0) {
      setRepo(giteaRepos[0]);
      setBranch(giteaRepos[0].defaultBranch ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, giteaRepos, repo]);

  const branchOptions = branches.length > 0 ? branches : branch ? [branch] : [];

  return (
    <>
      <TextField
        select
        fullWidth
        size="small"
        label={t("repo.repository")}
        value={repo?.fullName ?? ""}
        onChange={(e) => {
          const next = giteaRepos.find((r) => r.fullName === e.target.value) ?? null;
          setRepo(next);
          setBranch(next?.defaultBranch ?? "");
        }}
        helperText={isLoading ? t("repo.loading") : giteaRepos.length === 0 ? t("repo.none") : undefined}
      >
        {giteaRepos.map((r) => (
          <MenuItem key={r.fullName} value={r.fullName}>
            {r.fullName}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        fullWidth
        size="small"
        label={t("repo.branchFrom")}
        value={branchOptions.includes(branch) ? branch : ""}
        onChange={(e) => setBranch(e.target.value)}
        disabled={!repo}
      >
        {branchOptions.map((b) => (
          <MenuItem key={b} value={b}>
            {b}
          </MenuItem>
        ))}
      </TextField>
    </>
  );
}

/**
 * "Create branch" on a task (like Jira's dev panel): pick a Gitea repository, the branch to
 * start from, and a name pre-filled from the task's ref + title. The new branch is attached
 * to the task as a reference. Hidden when Gitea is off for the project or the viewer can't
 * edit it.
 */
function CreateBranchAction({ card, canEdit }: CardSlotContext) {
  const { t } = useTranslation();
  const { data: providers = [] } = useGetResourceProvidersQuery(card.projectId);
  const [open, setOpen] = useState(false);
  const [repo, setRepo] = useState<RepositoryDto | null>(null);
  const [fromBranch, setFromBranch] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; url?: string | null } | null>(null);
  const [createBranch, { isLoading: creating }] = useCreateBranchMutation();

  if (!canEdit || !providers.some((p) => p.key === "gitea")) {
    return null;
  }

  const openDialog = () => {
    setRepo(null);
    setFromBranch("");
    setName(suggestBranchName(cardRef(card), card.title));
    setError(null);
    setOpen(true);
  };

  const create = async () => {
    if (!repo) return;
    setError(null);
    try {
      const created = await createBranch({
        projectId: card.projectId,
        provider: "gitea",
        repository: repo.fullName,
        name: name.trim(),
        fromBranch,
        cardRef: `${card.projectKey}-${card.number}`,
      }).unwrap();
      setOpen(false);
      setDone(created);
    } catch (e) {
      setError(apiErrorMessage(e, t("branch.failed")));
    }
  };

  return (
    <>
      <Button startIcon={<CallSplitIcon />} onClick={openDialog}>
        {t("branch.create")}
      </Button>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t("branch.title", { ref: cardRef(card) })}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{
            mt: 0.5
          }}>
            {error && (
              <Typography variant="body2" color="error">
                {error}
              </Typography>
            )}
            <RepoBranchFields
              projectId={card.projectId}
              open={open}
              repo={repo}
              setRepo={setRepo}
              branch={fromBranch}
              setBranch={setFromBranch}
            />
            <TextField
              fullWidth
              size="small"
              label={t("branch.name")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              slotProps={{ input: { sx: { fontFamily: "monospace", fontSize: "0.85rem" } } }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t("dialog.cancel")}</Button>
          <Button
            variant="contained"
            disabled={creating || !repo || !fromBranch || !name.trim()}
            onClick={() => void create()}
          >
            {creating ? t("branch.creating") : t("branch.create")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={done != null}
        autoHideDuration={6000}
        onClose={() => setDone(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        message={
          done && (
            <span>
              {done.url ? (
                // The branch name is data, so it rides in as a tag's children rather than as markup.
                <Trans
                  i18nKey="branch.createdLink"
                  components={{
                    name: <span>{done.name}</span>,
                    a: <MuiLink href={done.url} target="_blank" rel="noopener" color="inherit" underline="always" />,
                  }}
                />
              ) : (
                t("branch.created", { name: done.name })
              )}
            </span>
          )
        }
      />
    </>
  );
}

/**
 * "Clone from Gitea" in the visual pipeline editor: picks a repository + branch and inserts
 * a `git url: ..., branch: ...` step so pipelines can check out project sources without anyone
 * hand-writing the clone line.
 */
function CloneStepPicker({ projectId, onInsert }: PipelineStepPickerContext) {
  const { t } = useTranslation();
  const { data: providers = [] } = useGetResourceProvidersQuery(projectId);
  const [open, setOpen] = useState(false);
  const [repo, setRepo] = useState<RepositoryDto | null>(null);
  const [branch, setBranch] = useState("");

  if (!providers.some((p) => p.key === "gitea")) {
    return null;
  }

  const quote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  const insert = () => {
    if (!repo) return;
    const url = repo.cloneUrl ?? `${repo.htmlUrl ?? repo.fullName}.git`;
    // i18n-exempt: a Jenkinsfile step, read by Jenkins rather than by a person
    onInsert([{ type: "custom", text: `git url: ${quote(url)}, branch: ${quote(branch || "main")}` }]);
    setOpen(false);
  };

  return (
    <>
      <Button
        size="small"
        startIcon={<SourceIcon />}
        onClick={() => {
          setRepo(null);
          setBranch("");
          setOpen(true);
        }}
      >
        {t("clone.button")}
      </Button>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t("clone.title")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{
            mt: 0.5
          }}>
            <Typography variant="body2" sx={{
              color: "text.secondary"
            }}>
              {t("clone.intro")}
            </Typography>
            <RepoBranchFields
              projectId={projectId}
              open={open}
              repo={repo}
              setRepo={setRepo}
              branch={branch}
              setBranch={setBranch}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t("dialog.cancel")}</Button>
          <Button variant="contained" disabled={!repo || !branch} onClick={insert}>
            {t("clone.add")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/** Decorates references resolved by the backend Gitea provider plugin, and contributes the
 * source-control UI: branch creation from tasks and the pipeline clone step. */
const giteaPlugin: FrontendPluginFactory = () => ({
  key: "gitea",
  chipColor: "success",
  CardAction: CreateBranchAction,
  slots: [{ slot: JENKINS_PIPELINE_STEP_PICKER, Component: CloneStepPicker }],
});

export default giteaPlugin;
