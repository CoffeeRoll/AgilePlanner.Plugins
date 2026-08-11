import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import HourglassEmptyIcon from "@mui/icons-material/HourglassEmpty";
import LocalCafeIcon from "@mui/icons-material/LocalCafe";
import LogoutIcon from "@mui/icons-material/Logout";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import VisibilityIcon from "@mui/icons-material/Visibility";
import {
  CardEditorDialog,
  UserAvatar,
  useGetProjectQuery,
} from "@agileplanner/plugin-sdk";
import { useApplyPokerPointsMutation, useCastPokerVoteMutation, useClearPokerVotesMutation, useCreatePokerSessionMutation, useEndPokerSessionMutation, useGetPokerSessionQuery, useGetPokerSessionsQuery, useRevealPokerVotesMutation, useSelectPokerCardMutation } from "./endpoints";
import type { PokerSessionDto } from "@agileplanner/plugin-sdk";
import {
  apiErrorMessage,
} from "@agileplanner/plugin-sdk";
import {
  canEditProject,
} from "@agileplanner/plugin-sdk";
import PokerBacklog from "./PokerBacklog";

/** Deck cards: Fibonacci plus two special cards. Values are the server's vote strings. */
const DECK: { value: string; label: string; title: string }[] = [
  { value: "0", label: "0", title: "0 points" },
  { value: "1", label: "1", title: "1 point" },
  { value: "2", label: "2", title: "2 points" },
  { value: "3", label: "3", title: "3 points" },
  { value: "5", label: "5", title: "5 points" },
  { value: "8", label: "8", title: "8 points" },
  { value: "13", label: "13", title: "13 points" },
  { value: "21", label: "21", title: "21 points" },
  { value: "coffee", label: "☕", title: "Needs more discussion" },
  { value: "?", label: "?", title: "Not enough information" },
];

const deckLabel = (value: string) => DECK.find((d) => d.value === value)?.label ?? value;

const noop = () => undefined;

/**
 * Planning poker rooms: each member can start one room per project (creating again rejoins
 * it); others join and vote on the task the FACILITATOR selects. Only the facilitator selects
 * the task, reveals votes, applies points, and ends the room. State polls so the room stays
 * live. The room shows the filterable backlog (the agenda) on the left, then the deck/votes
 * beside the full task view - the same panel you get clicking a card on the planning page.
 */
export default function PokerPage() {
  const projectId = Number(useParams().projectId);
  const [params, setParams] = useSearchParams();
  const sessionId = params.get("session") ? Number(params.get("session")) : null;

  const { data: project } = useGetProjectQuery(projectId);
  if (!project) return (
    <Typography sx={{
      color: "text.secondary"
    }}>Loading…</Typography>
  );

  return sessionId != null ? (
    <PokerRoom
      projectId={projectId}
      sessionId={sessionId}
      canEdit={canEditProject(project)}
      onLeave={() => setParams({})}
    />
  ) : (
    <PokerLobby
      projectId={projectId}
      canEdit={canEditProject(project)}
      onJoin={(id) => setParams({ session: String(id) })}
    />
  );
}

function PokerLobby({
  projectId,
  canEdit,
  onJoin,
}: {
  projectId: number;
  canEdit: boolean;
  onJoin: (sessionId: number) => void;
}) {
  // Rooms come and go; poll the lobby so new sessions appear.
  const { data: sessions = [] } = useGetPokerSessionsQuery(projectId, { pollingInterval: 5000 });
  const [createSession, { isLoading: creating }] = useCreatePokerSessionMutation();
  const [error, setError] = useState<string | null>(null);

  // One room per user: creating is idempotent - it opens (or reopens) the caller's own room.
  const start = async () => {
    try {
      const created = await createSession({ projectId }).unwrap();
      onJoin(created.id);
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't start the room."));
    }
  };

  return (
    <Box>
      <Typography variant="h4" sx={{
        mb: 0.5
      }}>
        Planning poker
      </Typography>
      <Typography
        variant="body2"
        sx={{
          color: "text.secondary",
          mb: 2
        }}>
        Join an open room, or open your own — as facilitator you pick the task, reveal the votes, and apply the estimate.
      </Typography>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {canEdit && (
        <Button variant="contained" startIcon={<AddIcon />} disabled={creating} onClick={() => void start()} sx={{ mb: 3 }}>
          Create room
        </Button>
      )}

      <Typography variant="subtitle1" sx={{
        mb: 1
      }}>
        Open rooms
      </Typography>
      {sessions.length === 0 ? (
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          No open rooms.{canEdit ? " Create one above." : " A project member can start one."}
        </Typography>
      ) : (
        <Paper variant="outlined" sx={{ maxWidth: 720 }}>
          <List disablePadding>
            {sessions.map((s) => (
              <ListItemButton key={s.id} onClick={() => onJoin(s.id)} sx={{ py: 1.25 }}>
                <ListItemText
                  primary={
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{
                        alignItems: "center",
                        flexWrap: "wrap"
                      }}>
                      <Typography sx={{
                        fontWeight: 600
                      }}>{s.facilitatorName}'s room</Typography>
                      <Chip size="small" variant="outlined" label={`${s.voterCount} voted`} />
                      {s.currentCardRef && (
                        <Chip size="small" color="primary" variant="outlined" label={`Pointing ${s.currentCardRef}`} />
                      )}
                    </Stack>
                  }
                  secondary={`Started ${new Date(s.createdAt).toLocaleString()}`}
                />
              </ListItemButton>
            ))}
          </List>
        </Paper>
      )}
    </Box>
  );
}

function PokerRoom({
  projectId,
  sessionId,
  canEdit,
  onLeave,
}: {
  projectId: number;
  sessionId: number;
  canEdit: boolean;
  onLeave: () => void;
}) {
  // Poll so every participant sees selections/votes/reveals arrive without refreshing.
  const { data: session, isError } = useGetPokerSessionQuery(sessionId, { pollingInterval: 3000 });
  const [castVote] = useCastPokerVoteMutation();
  const [selectCard] = useSelectPokerCardMutation();
  const [endSession] = useEndPokerSessionMutation();
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  };

  // Ending hard-deletes the room; always return to the lobby afterwards, even if it was
  // already gone (a second click), so nothing looks stuck.
  const end = async () => {
    try {
      await endSession(sessionId).unwrap();
    } catch {
      /* already removed - fall through to leaving */
    }
    onLeave();
  };

  if (isError) {
    return (
      <Box>
        <Button size="small" startIcon={<ArrowBackIcon />} onClick={onLeave}>
          Back to rooms
        </Button>
        <Alert severity="info" sx={{ mt: 2 }}>
          This room has ended or is no longer available.
        </Alert>
      </Box>
    );
  }
  if (!session) return (
    <Typography sx={{
      color: "text.secondary"
    }}>Loading…</Typography>
  );

  const isFacilitator = session.isFacilitator;
  const card = session.currentCard ?? null;

  return (
    <Box>
      <Stack
        direction="row"
        spacing={1}
        sx={{
          alignItems: "center",
          flexWrap: "wrap",
          mb: 0.5
        }}>
        <Button size="small" startIcon={<ArrowBackIcon />} onClick={onLeave}>
          Rooms
        </Button>
        <Typography variant="h5" sx={{ overflowWrap: "anywhere" }}>
          {session.facilitatorName}'s room
        </Typography>
        {isFacilitator && <Chip size="small" color="secondary" label="You facilitate" />}
        <Box sx={{ flexGrow: 1 }} />
        {/* Facilitator can end the room at any time, task selected or not. */}
        {isFacilitator && (
          <Button color="error" size="small" startIcon={<LogoutIcon />} onClick={() => void end()}>
            End session
          </Button>
        )}
      </Stack>
      <Typography
        variant="body2"
        sx={{
          color: "text.secondary",
          mb: 2
        }}>
        Facilitator: {session.facilitatorName}
      </Typography>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {/* Backlog sidebar (the room's agenda) beside the estimating area. */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "minmax(0, 300px) minmax(0, 1fr)" }, gap: 2, alignItems: "start" }}>
        <PokerBacklog
          projectId={projectId}
          currentCardId={card?.id ?? null}
          canSelect={isFacilitator}
          onSelect={(c) => run(() => selectCard({ sessionId, cardId: c.id }).unwrap())}
        />

        {!card ? (
          <Paper variant="outlined" sx={{ p: 3 }}>
            <Typography sx={{
              color: "text.secondary"
            }}>
              {isFacilitator
                ? "Pick a task from the backlog to start estimating."
                : "Waiting for the facilitator to pick a task…"}
            </Typography>
          </Paper>
        ) : (
          // The deck/votes beside the full task view, so everyone sees blockers, references,
          // and comments while estimating.
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "minmax(0, 360px) minmax(0, 1fr)" }, gap: 2, alignItems: "start" }}>
            <VotingColumn
              session={session}
              canVote={canEdit}
              onVote={(value) => run(() => castVote({ sessionId, value }).unwrap())}
              onError={setError}
            />
            {/* Keyed on updatedAt as well as id: applying points (or any edit) changes the
                card server-side, and the embedded editor only reads its fields on mount. */}
            <CardEditorDialog key={`${card.id}-${card.updatedAt}`} card={card} embedded readOnly onClose={noop} />
          </Box>
        )}
      </Box>
    </Box>
  );
}

// (Task selection lives in the backlog sidebar - see PokerBacklog.)

/** The left column: the deck, the voters, and the facilitator's round controls. */
function VotingColumn({
  session,
  canVote,
  onVote,
  onError,
}: {
  session: PokerSessionDto;
  canVote: boolean;
  onVote: (value: string) => void;
  onError: (m: string) => void;
}) {
  const [reveal] = useRevealPokerVotesMutation();
  const [clear] = useClearPokerVotesMutation();
  const [applyPoints] = useApplyPokerPointsMutation();

  const { votes, revealed, isFacilitator, myVote } = session;

  // Only numeric votes feed the average; coffee/? are opinions, not estimates.
  const numeric = revealed ? votes.map((v) => Number(v.value)).filter((n) => Number.isFinite(n)) : [];
  const average =
    numeric.length > 0 ? Math.round((numeric.reduce((s, n) => s + n, 0) / numeric.length) * 10) / 10 : null;
  const specials = revealed ? votes.filter((v) => v.value === "coffee" || v.value === "?").length : 0;

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      onError(apiErrorMessage(e));
    }
  };

  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      {/* Deck - anyone with edit rights in the project may vote. */}
      {canVote && (
        <>
          <Typography variant="subtitle2" gutterBottom>
            Your vote
          </Typography>
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{
              flexWrap: "wrap",
              mb: 2
            }}>
            {DECK.map((d) => (
              <Button
                key={d.value}
                variant={myVote === d.value ? "contained" : "outlined"}
                title={d.title}
                onClick={() => onVote(d.value)}
                sx={{ minWidth: 52, fontSize: "1.1rem", fontWeight: 700 }}
              >
                {d.label}
              </Button>
            ))}
          </Stack>
        </>
      )}

      {/* Voters */}
      <Typography variant="subtitle2" gutterBottom>
        Votes ({votes.length})
      </Typography>
      {votes.length === 0 ? (
        <Typography
          variant="body2"
          sx={{
            color: "text.secondary",
            mb: 2
          }}>
          No votes yet.
        </Typography>
      ) : (
        <Stack
          direction="row"
          spacing={2}
          useFlexGap
          sx={{
            flexWrap: "wrap",
            mb: 2
          }}>
          {votes.map((v) => (
            <Stack
              key={v.userId}
              spacing={0.5}
              sx={{
                alignItems: "center",
                width: 64
              }}>
              <UserAvatar name={v.displayName} imageUrl={v.profileImageUrl} size={36} />
              {v.value != null ? (
                v.value === "coffee" ? (
                  <Chip size="small" color="warning" icon={<LocalCafeIcon />} label="" sx={{ "& .MuiChip-label": { px: 0.5 } }} />
                ) : (
                  <Chip size="small" color="primary" label={deckLabel(v.value)} />
                )
              ) : (
                <HourglassEmptyIcon fontSize="small" color="disabled" titleAccess="Voted (hidden)" />
              )}
              <Typography variant="caption" noWrap sx={{ maxWidth: 64 }}>
                {v.displayName.split(" ")[0]}
              </Typography>
            </Stack>
          ))}
        </Stack>
      )}

      {revealed && (average != null || specials > 0) && (
        <Typography
          variant="body2"
          sx={{
            color: "text.secondary",
            mb: 2
          }}>
          {average != null ? `Average ${average}` : "No numeric votes"}
          {specials > 0 ? ` · ${specials} flagged for discussion / more info` : ""}
        </Typography>
      )}

      {/* Facilitator round controls (ending the room lives in the header). */}
      {isFacilitator && (
        <>
          <Divider sx={{ mb: 2 }} />
          <Stack direction="row" spacing={1} useFlexGap sx={{
            flexWrap: "wrap"
          }}>
            {!revealed && votes.length > 0 && (
              <Button variant="contained" startIcon={<VisibilityIcon />} onClick={() => run(() => reveal(session.id).unwrap())}>
                Reveal votes
              </Button>
            )}
            {revealed && average != null && (
              <Button
                variant="contained"
                color="success"
                startIcon={<CheckCircleIcon />}
                onClick={() => run(() => applyPoints({ sessionId: session.id, points: Math.round(average) }).unwrap())}
              >
                Apply {Math.round(average)} pts
              </Button>
            )}
            {votes.length > 0 && (
              <Button startIcon={<RestartAltIcon />} onClick={() => run(() => clear(session.id).unwrap())}>
                New round
              </Button>
            )}
          </Stack>
        </>
      )}
    </Paper>
  );
}
