import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import logoMark from "../assets/powr-logo.svg";
import "./styles.css";

const socket = io("/", { autoConnect: false });
const LIVE_GAME = {
  title: "The Quiet Hour",
  subtitle: "The Lockup",
  description: "A fast Mafia-style social deduction game set inside a staged prison game show.",
};
const HUB_SLIDES = [
  {
    key: "quiet-hour",
    eyebrow: "Featured",
    title: "The Quiet Hour",
    body: "Silence is your weapon. Survival is the only mission. Outthink. Outlast. Conquer.",
    cta: "Play Now",
    meta: "Live room count, phase timer, and lobby status update here.",
  },
  {
    key: "holding-cell",
    eyebrow: "Lobby",
    title: "Holding Cell",
    body: "See who is seated, who is ready, and whether the host can start the match.",
    cta: "Open Lobby",
    meta: "Min 5 players enforced by the server before start is allowed.",
  },
  {
    key: "squad-wallet",
    eyebrow: "Platform",
    title: "Shared Wallet",
    body: "Coins and XP stay with the account across every game on the platform.",
    cta: "View Rewards",
    meta: "Level, coins, and session activity are persisted in SQLite.",
  },
];

const SPOTLIGHT_GAMES = [
  {
    id: "quiet-hour",
    title: "The Quiet Hour",
    subtitle: "The Lockup",
    badge: "LIVE",
    description: "Interactive social deduction room with real-time chat, voting, and phase timers.",
    stats: ["Room-ready", "5-10 players", "Socket.IO"],
    action: "Play Now",
  },
  {
    id: "next-drop",
    title: "Next Drop",
    subtitle: "Coming Soon",
    badge: "COMING SOON",
    description: "Reserved slot for the next POWR release.",
    stats: ["Placeholder", "Not clickable", "Future game"],
  },
  {
    id: "in-development",
    title: "In Development",
    subtitle: "Coming Soon",
    badge: "COMING SOON",
    description: "Reserved slot for a future game or mode.",
    stats: ["Placeholder", "Not clickable", "Future game"],
  },
  {
    id: "live-events",
    title: "Live Events",
    subtitle: "Coming Soon",
    badge: "COMING SOON",
    description: "Platform events, tournaments, and special drops.",
    stats: ["Placeholder", "Not clickable", "Future game"],
  },
  {
    id: "clan-room",
    title: "Clan Room",
    subtitle: "Coming Soon",
    badge: "COMING SOON",
    description: "Shared clan space for squads and friends.",
    stats: ["Placeholder", "Not clickable", "Future game"],
  },
  {
    id: "arcade-slot",
    title: "Arcade Slot",
    subtitle: "Coming Soon",
    badge: "COMING SOON",
    description: "Reserved for quick-session arcade content.",
    stats: ["Placeholder", "Not clickable", "Future game"],
  },
];

const HUB_STATS = [
  { label: "Coins", value: "2,450" },
  { label: "XP", value: "12,540" },
  { label: "Online", value: "18" },
  { label: "Active Rooms", value: "4" },
];

const HUB_ACTIVITY = [
  { title: "Holding Cell created", detail: "Room J7K2QF", time: "just now" },
  { title: "Profile synced", detail: "Shared wallet loaded", time: "2m ago" },
  { title: "Game spotlight opened", detail: "The Quiet Hour", time: "5m ago" },
  { title: "Invite copied", detail: "Invite link generated", time: "8m ago" },
];

const HUB_FRIENDS = [
  { name: "Mika", status: "In Lobby" },
  { name: "Rae", status: "Ready" },
  { name: "Nova", status: "Online" },
  { name: "Jett", status: "Away" },
];

function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem("games-web-theme") || "dark");
  const [profile, setProfile] = useState(() => readJson("games-web-profile"));
  const [username, setUsername] = useState(profile?.username || "");
  const [room, setRoom] = useState(null);
  const [role, setRole] = useState(null);
  const [phase, setPhase] = useState({ phase: "HOLDING_CELL", endsAt: null });
  const [codeInput, setCodeInput] = useState(roomCodeFromPath());
  const [message, setMessage] = useState("");
  const [nightResult, setNightResult] = useState(null);
  const [investigation, setInvestigation] = useState(null);
  const [dayChat, setDayChat] = useState([]);
  const [syndicateChat, setSyndicateChat] = useState([]);
  const [chatText, setChatText] = useState("");
  const [syndicateText, setSyndicateText] = useState("");
  const [voteTally, setVoteTally] = useState({});
  const [gameOver, setGameOver] = useState(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [selectedGameId, setSelectedGameId] = useState("quiet-hour");
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("games-web-theme", theme);
  }, [theme]);

  useEffect(() => {
    socket.connect();

    socket.on("room:update", (nextRoom) => {
      setRoom(nextRoom);
      setPhase({ phase: nextRoom.phase, endsAt: nextRoom.endsAt });
    });
    socket.on("role:assigned", (payload) => setRole(payload));
    socket.on("phase:change", (payload) => {
      setPhase(payload);
      setMessage("");
    });
    socket.on("night:resolved", ({ removedId }) => setNightResult(removedId));
    socket.on("investigate:result", setInvestigation);
    socket.on("chat:day", (payload) => setDayChat((items) => [...items, payload]));
    socket.on("chat:syndicate", (payload) => setSyndicateChat((items) => [...items, payload]));
    socket.on("vote:update", ({ tally }) => setVoteTally(tally));
    socket.on("vote:result", (payload) => setMessage(voteResultText(payload)));
    socket.on("game:over", setGameOver);
    socket.on("profile:update", (nextProfile) => {
      setProfile(nextProfile);
      localStorage.setItem("games-web-profile", JSON.stringify(nextProfile));
    });
    socket.on("error:message", setMessage);

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    if (profile && codeInput && !room) {
      joinRoom(codeInput);
    }
  }, [profile]);

  const me = room?.players.find((player) => player.userId === profile?.userId);
  const livingPlayers = room?.players.filter((player) => player.alive) || [];
  const inviteUrl = room ? `${window.location.origin}/room/${room.roomCode}` : "";
  const selectedGame = useMemo(
    () => SPOTLIGHT_GAMES.find((game) => game.id === selectedGameId) || SPOTLIGHT_GAMES[0],
    [selectedGameId],
  );
  const filteredGames = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return SPOTLIGHT_GAMES.filter((game) => {
      if (!query) return true;
      return [game.title, game.subtitle, game.description, game.badge].join(" ").toLowerCase().includes(query);
    });
  }, [searchQuery]);

  async function signIn(event) {
    event.preventDefault();
    setMessage("");
    try {
      const response = await fetch("/api/auth/guest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not sign in.");
      setProfile(data);
      localStorage.setItem("games-web-profile", JSON.stringify(data));
    } catch (error) {
      setMessage(error.message);
    }
  }

  function createRoom() {
    setMessage("");
    resetMatchState();
    socket.emit("room:create", { username: profile.username }, (reply) => {
      if (reply?.error) {
        setMessage(reply.error);
        return;
      }
      window.history.replaceState(null, "", `/room/${reply.roomCode}`);
      setCodeInput(reply.roomCode);
    });
  }

  function joinRoom(code = codeInput) {
    setMessage("");
    resetMatchState();
    socket.emit("room:join", { roomCode: code, username: profile.username }, (reply) => {
      if (reply?.error) {
        setMessage(reply.error);
        return;
      }
      window.history.replaceState(null, "", `/room/${reply.roomCode}`);
      setCodeInput(reply.roomCode);
    });
  }

  function leaveRoom() {
    socket.emit("room:leave");
    setRoom(null);
    resetMatchState();
    window.history.replaceState(null, "", "/");
  }

  function resetMatchState() {
    setRole(null);
    setPhase({ phase: "HOLDING_CELL", endsAt: null });
    setNightResult(null);
    setInvestigation(null);
    setDayChat([]);
    setSyndicateChat([]);
    setVoteTally({});
    setGameOver(null);
  }

  if (!profile) {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <p className="eyebrow">POWR Games Web</p>
          <h1>One identity for every game.</h1>
          <p>Create a lightweight v1 profile with shared coins, XP, and level.</p>
          <form onSubmit={signIn}>
            <label htmlFor="username">Username</label>
            <input
              id="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="Enter your handle"
              maxLength={20}
              required
            />
            <button className="primary-button" type="submit">Enter Games Web</button>
          </form>
          {message ? <p className="alert">{message}</p> : null}
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" onClick={(event) => event.preventDefault()}>
          <img src={logoMark} alt="POWR" className="brand-logo" />
          <span>GAMES WEB</span>
        </a>
        <nav>
          <a className="active" href="#hub">Home</a>
          <a href="#games">Games</a>
          <a href="#room">Room</a>
          <a href="#profile">Profile</a>
        </nav>
        <button className="theme-toggle" type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
          {theme === "dark" ? "Light Mode" : "Dark Mode"}
        </button>
      </aside>

      <main className="main">
        <TopBar profile={profile} searchQuery={searchQuery} setSearchQuery={setSearchQuery} />
        {message ? <p className="toast">{message}</p> : null}
        {!room ? (
          <Hub
            codeInput={codeInput}
            setCodeInput={setCodeInput}
            createRoom={createRoom}
            joinRoom={joinRoom}
            activeSlide={activeSlide}
            setActiveSlide={setActiveSlide}
            selectedGame={selectedGame}
            setSelectedGameId={setSelectedGameId}
            filteredGames={filteredGames}
            searchQuery={searchQuery}
          />
        ) : (
          <RoomView
            room={room}
            me={me}
            role={role}
            phase={phase}
            inviteUrl={inviteUrl}
            livingPlayers={livingPlayers}
            nightResult={nightResult}
            investigation={investigation}
            dayChat={dayChat}
            syndicateChat={syndicateChat}
            chatText={chatText}
            setChatText={setChatText}
            syndicateText={syndicateText}
            setSyndicateText={setSyndicateText}
            voteTally={voteTally}
            gameOver={gameOver}
            leaveRoom={leaveRoom}
          />
        )}
      </main>
    </div>
  );
}

function TopBar({ profile, searchQuery, setSearchQuery }) {
  const xpProgress = Math.min(100, profile.xp % 100);
  return (
    <header className="topbar" id="profile">
      <label className="search">
        <span className="search-icon" aria-hidden="true">⌕</span>
        <input
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="Search games, players, or clans"
        />
      </label>
      <div className="account-strip">
        <span className="pill coin-pill"><span className="coin-icon">P</span>{profile.coins.toLocaleString()}</span>
        <span className="pill xp">XP {profile.xp.toLocaleString()}<i style={{ width: `${xpProgress}%` }} /></span>
        <span className="pill online-pill"><span className="dot" />18 Online</span>
        <span className="avatar" style={{ background: profile.avatar }}>{profile.username[0]}</span>
        <button className="chevron-pill" type="button" aria-label="Profile menu">⌄</button>
      </div>
    </header>
  );
}

function Hub({
  codeInput,
  setCodeInput,
  createRoom,
  joinRoom,
  activeSlide,
  setActiveSlide,
  selectedGame,
  setSelectedGameId,
  filteredGames,
  searchQuery,
}) {
  const slide = HUB_SLIDES[activeSlide] || HUB_SLIDES[0];
  const nextSlide = () => setActiveSlide((index) => (index + 1) % HUB_SLIDES.length);
  const prevSlide = () => setActiveSlide((index) => (index - 1 + HUB_SLIDES.length) % HUB_SLIDES.length);

  return (
    <>
      <section className="hero" id="hub">
        <button className="hero-arrow left" type="button" aria-label="Previous feature" onClick={prevSlide}>
          ‹
        </button>
        <div className="hero-copy">
          <p className="eyebrow">
            <span className="star">★</span> {slide.eyebrow}
          </p>
          <h1>{slide.title}</h1>
          <p>{slide.body}</p>
          <div className="hero-actions">
            <button className="primary-button" type="button" onClick={createRoom}>
              {slide.cta}
            </button>
            <span className="hero-meta">{slide.meta}</span>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="hero-clock" />
          <div className="hero-silhouette" />
        </div>
        <div className="hero-dots" aria-hidden="true">
          {HUB_SLIDES.map((item, index) => (
            <button
              key={item.key}
              type="button"
              className={index === activeSlide ? "active" : ""}
              onClick={() => setActiveSlide(index)}
              aria-label={`Show ${item.title}`}
            />
          ))}
        </div>
        <button className="hero-arrow right" type="button" aria-label="Next feature" onClick={nextSlide}>
          ›
        </button>
      </section>

      <section className="hub-grid" id="games" aria-label="Games">
        <div className="section-row">
          <h2>Games Spotlight</h2>
          <div className="section-tools">
            {searchQuery ? <span className="filter-chip">Filtered</span> : null}
            <a href="#games">View All Games <span aria-hidden="true">›</span></a>
          </div>
        </div>
        <div className="cards-row">
          {filteredGames.map((game) => (
            <GameCard
              key={game.id}
              live={game.id === "quiet-hour"}
              game={game}
              onPlay={createRoom}
              status={game.badge}
              accent={game.id === selectedGame.id ? "selected" : ""}
              onSelect={() => setSelectedGameId(game.id)}
            />
          ))}
        </div>
        <div className="hub-detail-grid">
          <section className="detail-panel">
            <p className="eyebrow">Selected Game</p>
            <h3>{selectedGame.title}</h3>
            <p>{selectedGame.description}</p>
            <ul className="detail-list">
              {selectedGame.stats.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </section>
          <section className="dashboard-panel">
            <div className="section-row tight">
              <h2>Platform Data</h2>
            </div>
            <div className="stats-row">
              {HUB_STATS.map((item) => (
                <article key={item.label} className="stat-card">
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                </article>
              ))}
            </div>
            <div className="mini-layout">
              <section className="mini-panel">
                <h3>Recent Activity</h3>
                <div className="feed-list">
                  {HUB_ACTIVITY.map((item) => (
                    <article key={item.title}>
                      <strong>{item.title}</strong>
                      <span>{item.detail}</span>
                      <small>{item.time}</small>
                    </article>
                  ))}
                </div>
              </section>
              <section className="mini-panel">
                <h3>Friends Online</h3>
                <div className="friend-list">
                  {HUB_FRIENDS.map((friend) => (
                    <button key={friend.name} type="button" className="friend-chip">
                      <span className="friend-dot" />
                      <span>{friend.name}</span>
                      <small>{friend.status}</small>
                    </button>
                  ))}
                </div>
              </section>
            </div>
          </section>
        </div>
      </section>
    </>
  );
}

function GameCard({ game, live, onPlay, status, accent, onSelect }) {
  return (
    <article
      className={`game-card ${live ? "live" : "disabled"} ${accent || ""}`}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          onSelect?.();
        }
      }}
    >
      <div className="game-art">
        <span className={live ? "live-tag" : "coming-tag"}>{status}</span>
      </div>
      <div className="game-copy">
        <h2>{game.title}</h2>
        <p className="game-subtitle">{game.subtitle}</p>
        <p className="game-description">{game.description}</p>
        {live ? (
          <button
            className="primary-button"
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onPlay();
            }}
          >
            Play Now
          </button>
        ) : null}
      </div>
    </article>
  );
}

function RoomView(props) {
  const { room, me, role, phase, leaveRoom, inviteUrl } = props;
  const phaseName = room.phase || phase.phase;
  return (
    <section className={`room-view lockup ${phaseName.toLowerCase()}`} id="room">
      <header className="room-header">
        <div>
          <p className="eyebrow">The Quiet Hour</p>
          <h1>{phaseTitle(phaseName)}</h1>
          <p>Room {room.roomCode} · {room.players.length}/10 players</p>
        </div>
        <div className="room-actions">
          <Timer endsAt={phase.endsAt} />
          <button type="button" onClick={() => copyInvite(inviteUrl)}>Invite Friend</button>
          <button type="button" onClick={leaveRoom}>Leave</button>
        </div>
      </header>

      {phaseName === "HOLDING_CELL" ? <Lobby room={room} me={me} /> : null}
      {phaseName === "THE_DEAL" ? <TheDeal role={role} /> : null}
      {phaseName === "LOCKDOWN" ? <Lockdown {...props} /> : null}
      {phaseName === "DAYBREAK" ? <Daybreak {...props} /> : null}
      {phaseName === "THE_VOTE" ? <Vote {...props} /> : null}
      {phaseName === "GAME_OVER" ? <GameOver {...props} /> : null}
    </section>
  );
}

function Lobby({ room, me }) {
  const needed = Math.max(0, 5 - room.players.length);
  const isHost = me?.isHost;
  return (
    <div className="lobby-grid">
      <div className="cell-table" aria-label="Holding Cell seats">
        {room.players.map((player, index) => (
          <PlayerSeat key={player.userId} player={player} index={index} total={Math.max(room.players.length, 5)} />
        ))}
        <div className="table-center">
          <strong>Holding Cell</strong>
          <span>{needed ? `${needed} more needed` : "Ready to start"}</span>
        </div>
      </div>
      <aside className="control-panel">
        <h2>Round Setup</h2>
        <p>Lockdown 45s · Daybreak 3m · Vote 60s</p>
        <button type="button" onClick={() => socket.emit("room:ready", { ready: !me?.ready })}>
          {me?.ready ? "Mark Not Ready" : "Ready Up"}
        </button>
        <button
          className="primary-button"
          type="button"
          disabled={!isHost || !room.canStart}
          onClick={() => socket.emit("game:start")}
        >
          Start The Deal
        </button>
        <p className="start-reason">{room.canStart ? "Host can start when the cell is ready." : room.startBlockReason}</p>
      </aside>
    </div>
  );
}

function PlayerSeat({ player, index, total }) {
  const angle = (index / total) * Math.PI * 2 - Math.PI / 2;
  const x = 50 + Math.cos(angle) * 38;
  const y = 50 + Math.sin(angle) * 38;
  return (
    <div className={`seat ${player.alive ? "" : "removed"}`} style={{ left: `${x}%`, top: `${y}%` }}>
      <span style={{ background: player.avatar }}>{player.username[0]}</span>
      <strong>{player.username}</strong>
      <small>{player.isHost ? "Host" : player.ready ? "Ready" : "Waiting"}</small>
    </div>
  );
}

function TheDeal({ role }) {
  return (
    <div className="deal-stage">
      <div className="role-card">
        <span>The Deal</span>
        <h2>{role?.role || "Drawing role"}</h2>
        <p>{role ? roleGuidance(role.role) : "Your private card is being dealt by the server."}</p>
      </div>
    </div>
  );
}

function Lockdown({ room, role, livingPlayers, syndicateChat, syndicateText, setSyndicateText, investigation }) {
  const actionType = role?.role === "Syndicate" ? "remove" : role?.role === "Medic" ? "protect" : role?.role === "Warden" ? "investigate" : null;
  return (
    <div className="phase-grid">
      <Panel title="Lockdown Actions">
        {actionType ? (
          <>
            <p>{nightActionCopy(actionType)}</p>
            <div className="target-list">
              {livingPlayers.map((player) => (
                <button key={player.userId} type="button" onClick={() => socket.emit("night:action", { actionType, targetId: player.userId })}>
                  {player.username}
                </button>
              ))}
            </div>
          </>
        ) : (
          <p>Stay quiet. Watch the cell. You have no night ability.</p>
        )}
        {investigation ? <p className="info">Investigation result: {investigation.suspicious ? "suspicious" : "not suspicious"}.</p> : null}
      </Panel>
      {role?.role === "Syndicate" ? (
        <ChatPanel
          title="Syndicate Channel"
          items={syndicateChat}
          value={syndicateText}
          setValue={setSyndicateText}
          onSend={() => sendChat("chat:syndicate", syndicateText, setSyndicateText)}
        />
      ) : (
        <Panel title="Cell Status"><p>Private channels are scoped by role. Only Syndicate sockets receive Syndicate messages.</p></Panel>
      )}
    </div>
  );
}

function Daybreak({ nightResult, livingPlayers, room, dayChat, chatText, setChatText }) {
  const removed = room.players.find((player) => player.userId === nightResult);
  return (
    <div className="phase-grid">
      <Panel title="Daybreak Reveal">
        <p>{removed ? `${removed.username} was removed during lockdown.` : "No one was removed during lockdown."}</p>
        <div className="target-list">
          {livingPlayers.map((player) => <span className="mini-player" key={player.userId}>{player.username}</span>)}
        </div>
      </Panel>
      <ChatPanel
        title="Day Chat"
        items={dayChat}
        value={chatText}
        setValue={setChatText}
        onSend={() => sendChat("chat:day", chatText, setChatText)}
      />
    </div>
  );
}

function Vote({ livingPlayers, voteTally }) {
  return (
    <div className="phase-grid">
      <Panel title="The Vote">
        <p>Majority removes one inmate. Ties cause no removal.</p>
        <div className="target-list">
          {livingPlayers.map((player) => (
            <button key={player.userId} type="button" onClick={() => socket.emit("vote:cast", { targetId: player.userId })}>
              {player.username}
            </button>
          ))}
        </div>
      </Panel>
      <Panel title="Vote Tally">
        {livingPlayers.map((player) => (
          <p key={player.userId}>{player.username}: {voteTally[player.userId] || 0}</p>
        ))}
      </Panel>
    </div>
  );
}

function GameOver({ gameOver }) {
  if (!gameOver) {
    return <Panel title="Game Over"><p>Resolving rewards.</p></Panel>;
  }
  return (
    <div className="results">
      <h2>{gameOver.winningTeam} win</h2>
      <div className="role-list">
        {gameOver.allRoles.map((player) => (
          <article key={player.userId}>
            <strong>{player.username}</strong>
            <span>{player.role}</span>
            <small>{gameOver.rewards[player.userId]?.coins || 0} coins · {gameOver.rewards[player.userId]?.xp || 0} XP</small>
          </article>
        ))}
      </div>
    </div>
  );
}

function Panel({ title, children }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function ChatPanel({ title, items, value, setValue, onSend }) {
  return (
    <section className="panel chat-panel">
      <h2>{title}</h2>
      <div className="chat-log">
        {items.map((item) => (
          <p key={item.id}><strong>{item.username}</strong> {item.text}</p>
        ))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSend();
        }}
      >
        <input value={value} onChange={(event) => setValue(event.target.value)} placeholder="Send a message" />
        <button type="submit">Send</button>
      </form>
    </section>
  );
}

function Timer({ endsAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const seconds = endsAt ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : null;
  return <span className="timer">{seconds === null ? "No timer" : `${seconds}s`}</span>;
}

function sendChat(event, text, setValue) {
  const clean = text.trim();
  if (!clean) return;
  socket.emit(event, { text: clean });
  setValue("");
}

function copyInvite(inviteUrl) {
  navigator.clipboard?.writeText(inviteUrl);
}

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function roomCodeFromPath() {
  const match = window.location.pathname.match(/\/room\/([A-Za-z0-9]{1,6})/);
  return match?.[1]?.toUpperCase() || "";
}

function phaseTitle(phase) {
  return {
    HOLDING_CELL: "Holding Cell",
    THE_DEAL: "The Deal",
    LOCKDOWN: "Lockdown",
    DAYBREAK: "Daybreak",
    THE_VOTE: "The Vote",
    GAME_OVER: "Game Over",
  }[phase] || "Holding Cell";
}

function roleGuidance(role) {
  return {
    Syndicate: "Coordinate during Lockdown and pick one inmate to remove.",
    Medic: "Protect one inmate during Lockdown.",
    Warden: "Investigate one inmate for suspicious activity.",
    Inmate: "Discuss, read the room, and vote out the Syndicate.",
  }[role];
}

function nightActionCopy(actionType) {
  return {
    remove: "Pick one inmate for the Syndicate removal.",
    protect: "Pick one inmate to protect. A protected target survives.",
    investigate: "Pick one inmate to investigate privately.",
  }[actionType];
}

function voteResultText(payload) {
  if (!payload?.removedId) {
    return "The vote tied. No one was removed.";
  }
  return `The vote removed a player. Revealed role: ${payload.revealedRole}.`;
}

createRoot(document.getElementById("root")).render(<App />);
