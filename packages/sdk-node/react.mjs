import {
  createContext,
  createElement,
  useContext,
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
} from "react";
import { createBffClient } from "./features.mjs";
import { createInteractionClient } from "./interaction.mjs";
const Context = createContext(null);
export function ImbriaProvider({
  children,
  origin,
  csrfToken,
  scopeKey,
  theme,
  transport,
  timeoutMs,
}) {
  const client = useMemo(
    () => createBffClient({ origin, csrfToken, transport, timeoutMs }),
    [origin, csrfToken, transport, timeoutMs, scopeKey],
  );
  const value = useMemo(
    () => ({ client, scopeKey, theme }),
    [client, scopeKey, theme],
  );
  return createElement(Context.Provider, { value }, children);
}
export function useImbria() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("ImbriaProvider required");
  return ctx;
}
export function useInteraction(options) {
  const { origin, uid, transport, timeoutMs } = options;
  return useMemo(
    () => createInteractionClient({ origin, uid, transport, timeoutMs }),
    [origin, uid, transport, timeoutMs],
  );
}
/** query and dependencyKey must identify the actual resource and argument set. */
export function useImbriaQuery(query, dependencyKey, enabled = true) {
  const { client, scopeKey } = useImbria();
  const current = useRef(query);
  current.current = query;
  const [revision, reload] = useState(0),
    [state, setState] = useState(null);
  const key = useMemo(
    () => ({ client, scopeKey, dependencyKey, revision, enabled }),
    [client, scopeKey, dependencyKey, revision, enabled],
  );
  useEffect(() => {
    if (!enabled) return;
    const ctl = new AbortController();
    Promise.resolve()
      .then(() => current.current(client, ctl.signal))
      .then(
        (data) => {
          if (!ctl.signal.aborted)
            setState({ key, data, error: undefined, loading: false });
        },
        (error) => {
          if (!ctl.signal.aborted)
            setState({ key, data: undefined, error, loading: false });
        },
      );
    return () => ctl.abort();
  }, [key]);
  return {
    ...(state?.key === key
      ? state
      : { data: undefined, error: undefined, loading: enabled }),
    reload: () => reload((v) => v + 1),
  };
}
export function useImbriaMutation(mutation) {
  const { client } = useImbria();
  const current = useRef(mutation);
  current.current = mutation;
  const running = useRef(null),
    [state, setState] = useState(null);
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
    },
    [client],
  );
  const run = useCallback(
    async (input) => {
      if (running.current) throw new Error("Mutation already running");
      const ctl = new AbortController();
      running.current = ctl;
      setState({ client, loading: true, data: undefined, error: undefined });
      try {
        const data = await current.current(client, input, ctl.signal);
        if (ctl.signal.aborted) throw new Error("Mutation cancelled");
        setState({ client, loading: false, data, error: undefined });
        return data;
      } catch (error) {
        if (!ctl.signal.aborted)
          setState({ client, loading: false, data: undefined, error });
        throw error;
      } finally {
        if (running.current === ctl) running.current = null;
      }
    },
    [client],
  );
  return {
    ...(state?.client === client
      ? state
      : { loading: false, data: undefined, error: undefined }),
    run,
    cancel: () => {
      running.current?.abort();
      running.current = null;
      setState(null);
    },
  };
}
