import { useCallback, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ensureInitialized, readCurrentContext } from "./storage/db";
import { RoomHome, type HomeRoute } from "./features/home/RoomHome";
import { WelcomePage } from "./features/welcome/WelcomePage";
type AppRoute = HomeRoute | "welcome";
const routes: HomeRoute[] = [
  "space",
  "life",
  "goals",
  "future",
  "gallery",
  "archive",
  "settings",
  "shop",
  "furnish",
  "onboarding",
  "wallet",
];
function routeFromHash(): AppRoute {
  const name = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  if (!name || name === "welcome") return "welcome";
  return routes.includes(name as HomeRoute) ? (name as HomeRoute) : "space";
}
export function App() {
  const [route, setRoute] = useState<AppRoute>(routeFromHash);
  const [initialized, setInitialized] = useState(false);
  const [bootError, setBootError] = useState("");
  const context = useLiveQuery(
    () => (initialized ? readCurrentContext() : null),
    [initialized],
    null,
  );
  const roomKey = context
    ? `${context.meta.activeDatasetId}:${context.chapter.id}`
    : "";
  const [readyRoom, setReadyRoom] = useState("");
  const onSceneReady = useCallback(() => setReadyRoom(roomKey), [roomKey]);
  const enterRoom = useCallback(() => {
    window.location.hash = "#/space";
  }, []);
  useEffect(() => {
    ensureInitialized()
      .then(() => setInitialized(true))
      .catch((error: unknown) =>
        setBootError(
          error instanceof Error ? error.message : "本地记录无法打开。",
        ),
      );
    const update = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  useEffect(() => {
    document.title = "理想生活 · 我的房间";
  }, []);
  if (bootError)
    return (
      <div className="boot-error" role="alert">
        <h1>本地记录暂时打不开</h1>
        <p>{bootError}</p>
        <button onClick={() => window.location.reload()}>重新打开</button>
      </div>
    );
  if (!context)
    return (
      <div className="boot-loading" role="status">
        正在打开你的生活空间…
      </div>
    );
  return (
    <WelcomePage
      active={route === "welcome"}
      roomReady={readyRoom === roomKey}
      onComplete={enterRoom}
      roomUI={
        <RoomHome
          key={roomKey}
          context={context}
          route={route === "welcome" ? "space" : route}
          onSceneReady={onSceneReady}
        />
      }
    />
  );
}
