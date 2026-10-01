import { useMemo, useState } from "react";
import {
  Box,
  Checkbox,
  Chip,
  FormControlLabel,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  CardTypeChip,
  useGetProjectCardsQuery,
  useGetProjectQuery,
  useGetSprintsQuery,
} from "@agileplanner/plugin-sdk";
import {
  CardType,
  SprintStatus,
  type CardDto,
} from "@agileplanner/plugin-sdk";
import {
  cardRef,
} from "@agileplanner/plugin-sdk";
import {
  projectFeatures,
} from "@agileplanner/plugin-sdk";

/** Only work items get pointed - epics/program epics are containers and milestones are markers. */
const isEstimable = (c: CardDto) =>
  c.type !== CardType.Epic && c.type !== CardType.ProgramEpic && c.type !== CardType.Milestone;

/**
 * The poker room's backlog sidebar: the project's estimable, unfinished work, filterable by
 * sprint, epic, and text, so a session can focus on one slice of the backlog. Everyone sees
 * it (it's the agenda); only the facilitator can select the task being pointed.
 */
export default function PokerBacklog({
  projectId,
  currentCardId,
  canSelect,
  onSelect,
}: {
  projectId: number;
  currentCardId: number | null;
  canSelect: boolean;
  onSelect: (card: CardDto) => void;
}) {
  const { data: project } = useGetProjectQuery(projectId);
  const { data: cards = [] } = useGetProjectCardsQuery(projectId);
  const features = projectFeatures(project);
  const { data: sprints = [] } = useGetSprintsQuery(projectId, { skip: !features.sprints });

  const [search, setSearch] = useState("");
  const [sprintFilter, setSprintFilter] = useState("");
  const [epicFilter, setEpicFilter] = useState("");
  const [unestimatedOnly, setUnestimatedOnly] = useState(false);

  const epics = useMemo(() => cards.filter((c) => c.type === CardType.Epic), [cards]);
  // Completed sprints are history - they'd only clutter the picker.
  const openSprints = useMemo(() => sprints.filter((s) => s.status !== SprintStatus.Completed), [sprints]);

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return cards
      .filter((c) => isEstimable(c) && !c.completedAt)
      .filter((c) => !unestimatedOnly || c.storyPoints == null)
      .filter((c) =>
        sprintFilter === "" ? true : sprintFilter === "none" ? c.sprintId == null : c.sprintId === Number(sprintFilter),
      )
      .filter((c) =>
        epicFilter === "" ? true : epicFilter === "none" ? c.epicId == null : c.epicId === Number(epicFilter),
      )
      .filter(
        (c) =>
          term.length === 0 ||
          c.title.toLowerCase().includes(term) ||
          cardRef(c).toLowerCase().includes(term),
      )
      // Unestimated first - that's what the room is here for.
      .sort((a, b) => Number(a.storyPoints != null) - Number(b.storyPoints != null) || a.id - b.id);
  }, [cards, search, sprintFilter, epicFilter, unestimatedOnly]);

  return (
    <Paper variant="outlined" sx={{ p: 1.5, display: "flex", flexDirection: "column", maxHeight: { md: "calc(100vh - 220px)" } }}>
      <Typography variant="subtitle2" gutterBottom>
        Backlog
      </Typography>

      <Stack spacing={1} sx={{ flexShrink: 0 }}>
        <TextField
          size="small"
          placeholder="Search tasks..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {features.sprints && (
          <TextField select size="small" label="Sprint" value={sprintFilter} onChange={(e) => setSprintFilter(e.target.value)}>
            <MenuItem value="">Any sprint</MenuItem>
            <MenuItem value="none">Backlog (no sprint)</MenuItem>
            {openSprints.map((s) => (
              <MenuItem key={s.id} value={String(s.id)}>
                {s.name}
                {s.isActive ? " (active)" : ""}
              </MenuItem>
            ))}
          </TextField>
        )}
        {features.epics && epics.length > 0 && (
          <TextField select size="small" label="Epic" value={epicFilter} onChange={(e) => setEpicFilter(e.target.value)}>
            <MenuItem value="">Any epic</MenuItem>
            <MenuItem value="none">No epic</MenuItem>
            {epics.map((e) => (
              <MenuItem key={e.id} value={String(e.id)}>
                {cardRef(e)} | {e.title}
              </MenuItem>
            ))}
          </TextField>
        )}
        <FormControlLabel
          sx={{ ml: 0 }}
          control={
            <Checkbox size="small" checked={unestimatedOnly} onChange={(e) => setUnestimatedOnly(e.target.checked)} />
          }
          label={<Typography variant="body2">Unestimated only</Typography>}
        />
      </Stack>

      <Typography
        variant="caption"
        sx={{
          color: "text.secondary",
          mt: 0.5,
          flexShrink: 0
        }}>
        {shown.length} item{shown.length === 1 ? "" : "s"}
      </Typography>

      <Box sx={{ overflowY: "auto", minHeight: 0, mt: 0.5 }}>
        {shown.length === 0 ? (
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              p: 1
            }}>
            Nothing matches these filters.
          </Typography>
        ) : (
          <List dense disablePadding>
            {shown.map((c) => (
              <ListItemButton
                key={c.id}
                selected={c.id === currentCardId}
                // Participants see the agenda but can't steer the room.
                disabled={!canSelect}
                onClick={() => onSelect(c)}
                sx={{ borderRadius: 1, alignItems: "flex-start" }}
              >
                <ListItemText
                  primary={
                    <Stack
                      direction="row"
                      spacing={0.75}
                      useFlexGap
                      sx={{
                        alignItems: "center",
                        flexWrap: "wrap"
                      }}>
                      <CardTypeChip card={c} />
                      <Typography variant="caption" sx={{
                        color: "text.secondary"
                      }}>
                        {cardRef(c)}
                      </Typography>
                      {c.storyPoints != null && <Chip size="small" variant="outlined" label={`${c.storyPoints} pt`} />}
                    </Stack>
                  }
                  secondary={
                    <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                      {c.title}
                    </Typography>
                  }
                />
              </ListItemButton>
            ))}
          </List>
        )}
      </Box>
    </Paper>
  );
}
