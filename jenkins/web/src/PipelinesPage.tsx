import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableSortLabel,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import ViewModuleIcon from "@mui/icons-material/ViewModule";
import ViewListIcon from "@mui/icons-material/ViewList";
import RefreshIcon from "@mui/icons-material/Refresh";
import {
  apiErrorMessage,
  useGetProjectQuery,
  useLiveNotice,
  useLiveStatus,
  useTranslation,
} from "@agileplanner/plugin-sdk";
import { useCreatePipelineMutation, useDeletePipelineMutation, useGetBuildNoticesQuery, useGetPipelinesQuery, useRunPipelineMutation } from "./endpoints";
import { PLUGIN_NAME, RUN_TOPIC } from "./liveTopics";
import type { PipelineDto, PipelineRunResultDto } from "./pipelineTypes";
import {
  canEditProject,
} from "@agileplanner/plugin-sdk";
import {
  ciStatusInfo,
  isCiBuilding,
  isCiFail,
} from "@agileplanner/plugin-sdk";
import { leafStages, parseJenkinsfile } from "./jenkinsfile";
import {
  defaultDescending,
  filterSortPipelines,
  isLinked,
  type LastRunFilter,
  type PipelineSortKey,
} from "./pipelineBrowse";
import StageLibrary from "./StageLibrary";
import { RunOutcome } from "./RunOutcome";
import {
  timeAgo,
} from "@agileplanner/plugin-sdk";

type SortKey = PipelineSortKey;
type ViewMode = "cards" | "table";

/**
 * How many stages a pipeline actually RUNS.
 *
 * Branches count; the stage wrapping them does not, because a container runs nothing and no run
 * ever reports it (Specs/PipelineEditor.md). Both paths honour the same rule so that one file does
 * not report two different numbers depending on whether the visual editor happens to understand it -
 * which is exactly what would have happened once groups became parseable, since the fallback counts
 * every `stage(` including containers.
 */
function stageCount(definition: string): number {
  const model = parseJenkinsfile(definition);
  if (model) return leafStages(model).length;

  // Code-only definitions. Each parallel block is wrapped in exactly one container stage, so
  // subtracting the blocks removes the containers - exact for the canonical shape, and right for
  // ordinary hand-written declarative.
  const stages = definition.match(/stage\s*\(/g)?.length ?? 0;
  const containers = definition.match(/parallel\s*\{/g)?.length ?? 0;
  return Math.max(stages - containers, 0);
}

/**
 * Browse hub for a project's pipelines: scan each pipeline's name, size, and last CI-run status;
 * filter/sort to find one; run it, open it in CI, edit it, or create a new one. The editor lives
 * on its own route.
 */
export default function PipelinesPage() {
  const { t } = useTranslation();
  const projectId = Number(useParams().projectId);
  const navigate = useNavigate();
  const { data: project } = useGetProjectQuery(projectId);
  // pollMs is raised to a few seconds while any pipeline is building (see anyBuilding below), so the
  // list re-fetches - and the server re-resolves in-progress jobs - until the build finishes.
  const [pollMs, setPollMs] = useState(0);
  const {
    data: pipelines = [],
    isLoading,
    isFetching,
    refetch,
  } = useGetPipelinesQuery(projectId, { skip: !projectId, pollingInterval: pollMs });
  // Any build starting or finishing in the project, told by the live stream, reloads the list.
  useLiveNotice(PLUGIN_NAME, RUN_TOPIC, () => void refetch());
  const streamLive = useLiveStatus();
  const { data: buildNotices } = useGetBuildNoticesQuery();
  const told = streamLive && (buildNotices?.enabled ?? false);

  const [createPipeline, { isLoading: creating }] = useCreatePipelineMutation();
  const [deletePipeline] = useDeletePipelineMutation();
  const [runPipeline] = useRunPipelineMutation();

  const canEdit = canEditProject(project);

  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError(apiErrorMessage(e));

  const [search, setSearch] = useState("");
  const [lastRunFilter, setLastRunFilter] = useState<LastRunFilter>("all");
  const [sort, setSort] = useState<SortKey>("updated");
  const [descending, setDescending] = useState(true);
  const [view, setView] = useState<ViewMode>(() =>
    (localStorage.getItem("pipelines.view") as ViewMode) || "cards",
  );
  const setViewMode = (v: ViewMode) => {
    setView(v);
    localStorage.setItem("pipelines.view", v);
  };
  const chooseSort = (key: SortKey) => {
    setSort(key);
    setDescending(defaultDescending(key));
  };
  const toggleSort = (key: SortKey) => {
    if (sort === key) setDescending((d) => !d);
    else chooseSort(key);
  };

  const [tab, setTab] = useState(0);
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<PipelineDto | null>(null);
  const [runResult, setRunResult] = useState<PipelineRunResultDto | null>(null);
  // Client time (ms) at which each pipeline was last Run, so we can optimistically show "Building"
  // until the server re-resolves that pipeline's job after the run.
  const [runningSince, setRunningSince] = useState<Record<number, number>>({});

  // Overlay optimistic "Building" on a just-run pipeline until the server reflects the run - i.e.
  // it reports the job as building, or it re-resolved the status after we launched it.
  const decorated = useMemo(
    () =>
      pipelines.map((p) => {
        const since = runningSince[p.id];
        if (since == null) return p;
        const reflected =
          isCiBuilding(p.lastRunStatus) ||
          (p.lastRunSyncedAt != null && Date.parse(p.lastRunSyncedAt) > since);
        return reflected ? p : { ...p, lastRunStatus: "building" };
      }),
    [pipelines, runningSince],
  );

  // Drop optimistic marks once the server has caught up, so polling can wind down.
  useEffect(() => {
    setRunningSince((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const p of pipelines) {
        const since = next[p.id];
        if (since == null) continue;
        if (isCiBuilding(p.lastRunStatus) || (p.lastRunSyncedAt != null && Date.parse(p.lastRunSyncedAt) > since)) {
          delete next[p.id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [pipelines]);

  // Poll (which also drives the server's re-resolve) while a build is running and we're on the list:
  // often when nothing else will say it finished, rarely when Jenkins reports builds back and the
  // live stream is open to hear it.
  const anyBuilding = decorated.some((p) => isCiBuilding(p.lastRunStatus));
  useEffect(() => {
    setPollMs(tab === 0 && anyBuilding ? (told ? 30000 : 6000) : 0);
  }, [tab, anyBuilding, told]);

  // Stage counts parse the Jenkinsfile, so compute them once per list rather than per sort/render.
  const stagesById = useMemo(
    () => new Map(pipelines.map((p) => [p.id, stageCount(p.definition)])),
    [pipelines],
  );
  const stagesOf = (p: PipelineDto) => stagesById.get(p.id) ?? 0;

  const failingCount = decorated.filter((p) => isCiFail(p.lastRunStatus)).length;
  const unlinkedCount = decorated.filter((p) => !isLinked(p)).length;

  const shown = useMemo(
    () =>
      filterSortPipelines(decorated, { search, lastRun: lastRunFilter, sort, descending }, (p) => stagesById.get(p.id) ?? 0),
    [decorated, search, lastRunFilter, sort, descending, stagesById],
  );

  const sortHeader = (field: SortKey, label: string, align: "left" | "right" = "left") => {
    const active = sort === field;
    const direction = active ? (descending ? "desc" : "asc") : "asc";
    return (
      <TableCell sortDirection={active ? direction : false} align={align} sx={{ whiteSpace: "nowrap" }}>
        <TableSortLabel active={active} direction={direction} onClick={() => toggleSort(field)}>
          {label}
        </TableSortLabel>
      </TableCell>
    );
  };

  const openEditor = (id: number) => navigate(`/projects/${projectId}/pipelines/${id}`);
  const openRuns = (id: number) => navigate(`/projects/${projectId}/pipelines/${id}/runs`);

  const create = (name: string) => {
    createPipeline({ projectId, name: name.trim() })
      .unwrap()
      .then((p) => {
        setCreatingOpen(false);
        openEditor(p.id);
      })
      .catch(fail);
  };

  const run = (p: PipelineDto) => {
    runPipeline(p.id)
      .unwrap()
      .then((res) => {
        setRunResult(res);
        if (res.started) setRunningSince((s) => ({ ...s, [p.id]: Date.now() }));
      })
      .catch((e: unknown) => {
        setRunResult({ started: false, message: apiErrorMessage(e, t("trigger.failed")) });
      });
  };

  const doDelete = () => {
    if (!confirmDelete) return;
    deletePipeline(confirmDelete.id)
      .unwrap()
      .then(() => setConfirmDelete(null))
      .catch(fail);
  };

  if (!project) return (
    <Typography sx={{
      color: "text.secondary"
    }}>{t("common.loading")}</Typography>
  );

  const filtered = pipelines.length > 0 && shown.length === 0;

  return (
    <Box>
      <Typography variant="h4">{t("list.title")}</Typography>
      <Typography variant="caption" sx={{
        color: "text.secondary"
      }}>
        {t("list.caption")}
      </Typography>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: 1, borderColor: "divider", mt: 1, mb: 2 }}>
        <Tab label={t("list.tabPipelines")} />
        <Tab label={t("list.tabLibrary")} />
      </Tabs>

      {tab === 1 ? (
        <StageLibrary projectId={projectId} canEdit={canEdit} />
      ) : (
        <>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              justifyContent: "flex-end",
              alignItems: "center",
              mb: 1.5
            }}>
            {anyBuilding && (
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  mr: "auto"
                }}>
                {t("list.building")}
              </Typography>
            )}
            <Tooltip title={t("list.refreshStatuses")}>
              <span>
                <IconButton onClick={() => refetch()} disabled={isFetching} aria-label={t("list.refresh")}>
                  {isFetching ? <CircularProgress size={20} /> : <RefreshIcon />}
                </IconButton>
              </span>
            </Tooltip>
            {canEdit && (
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreatingOpen(true)}>
                {t("list.new")}
              </Button>
            )}
          </Stack>

          {error && (
            <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
              {error}
            </Alert>
          )}

          {isLoading ? (
        <Typography sx={{
          color: "text.secondary"
        }}>{t("common.loading")}</Typography>
      ) : pipelines.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
          <Typography sx={{
            color: "text.secondary"
          }}>
            {canEdit ? t("list.emptyCanCreate") : t("list.empty")}
          </Typography>
        </Paper>
      ) : (
        <>
          {/* Filter / sort bar */}
          <Stack
            direction="row"
            spacing={1.5}
            useFlexGap
            sx={{
              flexWrap: "wrap",
              alignItems: "center",
              mb: 1.5
            }}>
            <TextField
              size="small"
              placeholder={t("list.search")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ minWidth: 220, flex: 1 }}
            />
            <TextField
              select
              size="small"
              label={t("list.lastRun")}
              value={lastRunFilter}
              onChange={(e) => setLastRunFilter(e.target.value as LastRunFilter)}
              sx={{ minWidth: 150 }}
            >
              <MenuItem value="all">{t("list.filters.all")}</MenuItem>
              <MenuItem value="passing">{t("list.filters.passing")}</MenuItem>
              <MenuItem value="failing">{t("list.filters.failing")}</MenuItem>
              <MenuItem value="building">{t("list.filters.building")}</MenuItem>
              <MenuItem value="unlinked">{t("list.filters.unlinked")}</MenuItem>
            </TextField>
            <TextField select size="small" label={t("list.sort")} value={sort} onChange={(e) => chooseSort(e.target.value as SortKey)} sx={{ minWidth: 150 }}>
              <MenuItem value="updated">{t("list.sorts.updated")}</MenuItem>
              <MenuItem value="name">{t("list.sorts.name")}</MenuItem>
              <MenuItem value="lastrun">{t("list.sorts.lastrun")}</MenuItem>
              <MenuItem value="stages">{t("list.sorts.stages")}</MenuItem>
            </TextField>
            <Box sx={{ flexGrow: 1 }} />
            <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setViewMode(v)} aria-label={t("list.viewMode")}>
              <ToggleButton value="table" aria-label={t("list.tableView")}>
                <Tooltip title={t("list.tableView")}>
                  <ViewListIcon fontSize="small" />
                </Tooltip>
              </ToggleButton>
              <ToggleButton value="cards" aria-label={t("list.cardView")}>
                <Tooltip title={t("list.cardView")}>
                  <ViewModuleIcon fontSize="small" />
                </Tooltip>
              </ToggleButton>
            </ToggleButtonGroup>
          </Stack>

          {/* Health strip - clickable quick-filters. */}
          <Stack
            direction="row"
            spacing={2}
            useFlexGap
            sx={{
              flexWrap: "wrap",
              mb: 2
            }}>
            <Typography variant="body2" sx={{
              color: "text.secondary"
            }}>
              {t("list.count", { count: pipelines.length })}
            </Typography>
            <Typography
              variant="body2"
              color={failingCount ? "error.main" : "text.secondary"}
              sx={{ cursor: "pointer" }}
              onClick={() => setLastRunFilter(lastRunFilter === "failing" ? "all" : "failing")}
            >
              {t("list.failing", { count: failingCount })}
            </Typography>
            <Typography
              variant="body2"
              onClick={() => setLastRunFilter(lastRunFilter === "unlinked" ? "all" : "unlinked")}
              sx={{
                color: "text.secondary",
                cursor: "pointer"
              }}>
              {t("list.neverRun", { count: unlinkedCount })}
            </Typography>
          </Stack>

          {filtered ? (
            <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
              <Typography gutterBottom sx={{
                color: "text.secondary"
              }}>
                {t("list.noMatch")}
              </Typography>
              <Button
                size="small"
                onClick={() => {
                  setSearch("");
                  setLastRunFilter("all");
                }}
              >
                {t("list.clearFilters")}
              </Button>
            </Paper>
          ) : view === "cards" ? (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 2, alignItems: "stretch" }}>
              {shown.map((pipeline) => (
                <PipelineCard
                  key={pipeline.id}
                  pipeline={pipeline}
                  stages={stagesOf(pipeline)}
                  canEdit={canEdit}
                  onOpen={() => openEditor(pipeline.id)}
                  onViewRuns={() => openRuns(pipeline.id)}
                  onRun={() => run(pipeline)}
                  onDelete={() => setConfirmDelete(pipeline)}
                />
              ))}
            </Box>
          ) : (
            <Paper variant="outlined" sx={{ overflowX: "auto" }}>
              <Table size="small" sx={{ minWidth: 760 }}>
                <TableHead>
                  <TableRow>
                    {sortHeader("ref", t("columns.ref"))}
                    {sortHeader("name", t("columns.name"))}
                    {sortHeader("stages", t("columns.stages"), "right")}
                    {sortHeader("lastrun", t("columns.lastRun"))}
                    {sortHeader("updated", t("columns.updated"))}
                    {canEdit && <TableCell />}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shown.map((pipeline) => (
                    <PipelineTableRow
                      key={pipeline.id}
                      pipeline={pipeline}
                      stages={stagesOf(pipeline)}
                      canEdit={canEdit}
                      onOpen={() => openEditor(pipeline.id)}
                      onViewRuns={() => openRuns(pipeline.id)}
                      onRun={() => run(pipeline)}
                      onDelete={() => setConfirmDelete(pipeline)}
                    />
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}
        </>
      )}

      <CreatePipelineDialog open={creatingOpen} busy={creating} onClose={() => setCreatingOpen(false)} onCreate={create} />

      <Dialog open={confirmDelete != null} onClose={() => setConfirmDelete(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t("deletePipeline.title")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {confirmDelete && t("deletePipeline.body", { ref: confirmDelete.refCode, name: confirmDelete.name })}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDelete(null)}>{t("common.cancel")}</Button>
          <Button color="error" variant="contained" onClick={doDelete}>
            {t("common.delete")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={runResult != null}
        autoHideDuration={6000}
        onClose={() => setRunResult(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        message={runResult && <RunOutcome result={runResult} linkKey="trigger.resultOpenCi" />}
      />
        </>
      )}
    </Box>
  );
}

function PipelineCard({
  pipeline,
  stages,
  canEdit,
  onOpen,
  onViewRuns,
  onRun,
  onDelete,
}: {
  pipeline: PipelineDto;
  stages: number;
  canEdit: boolean;
  onOpen: () => void;
  onViewRuns: () => void;
  onRun: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const closeMenu = () => setMenuAnchor(null);
  const linked = isLinked(pipeline);

  return (
    <Card variant="outlined" sx={{ display: "flex", flexDirection: "column" }}>
      <CardContent sx={{ flexGrow: 1, cursor: "pointer" }} onClick={onOpen}>
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: "center",
            mb: 1
          }}>
          <Chip size="small" variant="outlined" label={pipeline.refCode} />
          <Typography noWrap sx={{
            fontWeight: 600
          }}>
            {pipeline.name}
          </Typography>
        </Stack>
        <Typography
          variant="caption"
          sx={{
            color: "text.secondary",
            display: "block",
            mb: 0.75
          }}>
          {t("list.stages", { count: stages })}
        </Typography>
        {pipeline.lastRunStatus ? (
          <Stack
            direction="row"
            spacing={0.75}
            useFlexGap
            sx={{
              alignItems: "center",
              flexWrap: "wrap"
            }}>
            <Chip size="small" color={ciStatusInfo(pipeline.lastRunStatus).color} label={ciStatusInfo(pipeline.lastRunStatus).label} />
            {pipeline.lastRunSyncedAt && (
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {t("list.synced", { when: timeAgo(pipeline.lastRunSyncedAt) })}
              </Typography>
            )}
          </Stack>
        ) : (
          <Typography variant="caption" sx={{
            color: "text.secondary"
          }}>
            {linked ? t("list.notBuilt") : t("list.notRun")}
          </Typography>
        )}
      </CardContent>
      <CardActions sx={{ justifyContent: "space-between" }}>
        {canEdit ? (
          <Tooltip title={linked ? t("trigger.run") : t("trigger.ownJob")}>
            <span>
              <Button size="small" color="success" startIcon={<PlayArrowIcon />} onClick={onRun}>
                {t("trigger.run")}
              </Button>
            </span>
          </Tooltip>
        ) : (
          <Button size="small" onClick={onOpen}>
            {t("common.view")}
          </Button>
        )}
        {canEdit && (
          <>
            <IconButton size="small" aria-label={t("common.moreActions")} onClick={(e) => setMenuAnchor(e.currentTarget)}>
              <MoreVertIcon fontSize="small" />
            </IconButton>
            <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={closeMenu}>
              <MenuItem
                onClick={() => {
                  closeMenu();
                  onOpen();
                }}
              >
                {t("common.edit")}
              </MenuItem>
              {/* Straight to the run graph, without going through the editor first. */}
              <MenuItem
                onClick={() => {
                  closeMenu();
                  onViewRuns();
                }}
              >
                {t("common.viewRuns")}
              </MenuItem>
              {pipeline.lastRunUrl && (
                <MenuItem
                  component="a"
                  href={pipeline.lastRunUrl}
                  target="_blank"
                  rel="noopener"
                  onClick={closeMenu}
                >
                  {t("list.openInCi")}
                </MenuItem>
              )}
              <MenuItem
                onClick={() => {
                  closeMenu();
                  onDelete();
                }}
                sx={{ color: "error.main" }}
              >
                {t("common.delete")}
              </MenuItem>
            </Menu>
          </>
        )}
      </CardActions>
    </Card>
  );
}

function PipelineTableRow({
  pipeline,
  stages,
  canEdit,
  onOpen,
  onViewRuns,
  onRun,
  onDelete,
}: {
  pipeline: PipelineDto;
  stages: number;
  canEdit: boolean;
  onOpen: () => void;
  onViewRuns: () => void;
  onRun: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const closeMenu = () => setMenuAnchor(null);
  const linked = isLinked(pipeline);

  return (
    <TableRow hover sx={{ cursor: "pointer" }} onClick={onOpen}>
      <TableCell sx={{ whiteSpace: "nowrap" }}>
        <Chip size="small" variant="outlined" label={pipeline.refCode} />
      </TableCell>
      <TableCell>{pipeline.name}</TableCell>
      <TableCell align="right">{stages}</TableCell>
      <TableCell sx={{ whiteSpace: "nowrap" }}>
        {pipeline.lastRunStatus ? (
          <Stack direction="row" spacing={0.75} sx={{
            alignItems: "center"
          }}>
            <Chip size="small" color={ciStatusInfo(pipeline.lastRunStatus).color} label={ciStatusInfo(pipeline.lastRunStatus).label} />
            {pipeline.lastRunSyncedAt && (
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {timeAgo(pipeline.lastRunSyncedAt)}
              </Typography>
            )}
          </Stack>
        ) : (
          <Typography variant="caption" sx={{
            color: "text.secondary"
          }}>
            {linked ? t("list.notBuilt") : t("list.notRun")}
          </Typography>
        )}
      </TableCell>
      <TableCell sx={{ whiteSpace: "nowrap" }}>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }}>
          {timeAgo(pipeline.updatedAt)}
        </Typography>
      </TableCell>
      {canEdit && (
        <TableCell align="right" sx={{ whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
          <Tooltip title={linked ? t("trigger.run") : t("trigger.ownJob")}>
            <span>
              <IconButton size="small" color="success" onClick={onRun} aria-label={t("trigger.run")}>
                <PlayArrowIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <IconButton size="small" aria-label={t("common.moreActions")} onClick={(e) => setMenuAnchor(e.currentTarget)}>
            <MoreVertIcon fontSize="small" />
          </IconButton>
          <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={closeMenu}>
            <MenuItem
              onClick={() => {
                closeMenu();
                onOpen();
              }}
            >
              {t("common.edit")}
            </MenuItem>
            <MenuItem
              onClick={() => {
                closeMenu();
                onViewRuns();
              }}
            >
              {t("common.viewRuns")}
            </MenuItem>
            {pipeline.lastRunUrl && (
              <MenuItem component="a" href={pipeline.lastRunUrl} target="_blank" rel="noopener" onClick={closeMenu}>
                {t("list.openInCi")}
              </MenuItem>
            )}
            <MenuItem
              onClick={() => {
                closeMenu();
                onDelete();
              }}
              sx={{ color: "error.main" }}
            >
              {t("common.delete")}
            </MenuItem>
          </Menu>
        </TableCell>
      )}
    </TableRow>
  );
}

function CreatePipelineDialog({
  open,
  busy,
  onClose,
  onCreate,
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onCreate: (name: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");

  useEffect(() => {
    if (open) setName("");
  }, [open]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t("list.new")}</DialogTitle>
      <DialogContent>
        <TextField
          autoFocus
          fullWidth
          size="small"
          label={t("common.name")}
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim()) onCreate(name);
          }}
          sx={{ mt: 0.5 }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="contained" disabled={busy || !name.trim()} onClick={() => onCreate(name)}>
          {t("common.create")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
