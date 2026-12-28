import type { ReactNode, ReactElement } from "react";
import type { BffClient, BffOptions, TransportOptions } from "./features.js";
import type { InteractionClient } from "./interaction.js";
export interface ImbriaTheme {
  direction?: "rtl" | "ltr";
  locale?: string;
  accentColor?: string;
  density?: "compact" | "comfortable";
}
export interface ImbriaProviderProps extends BffOptions {
  children?: ReactNode;
  scopeKey: string;
  theme?: ImbriaTheme;
}
export function ImbriaProvider(props: ImbriaProviderProps): ReactElement;
export function useImbria(): {
  client: BffClient;
  scopeKey: string;
  theme?: ImbriaTheme;
};
export function useInteraction(
  options: TransportOptions & { uid: string },
): InteractionClient;
export function useImbriaQuery<T>(
  query: (client: BffClient, signal: AbortSignal) => Promise<T>,
  dependencyKey: string,
  enabled?: boolean,
): {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
};
export function useImbriaMutation<I, T>(
  mutation: (client: BffClient, input: I, signal: AbortSignal) => Promise<T>,
): {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  run: (input: I) => Promise<T>;
  cancel: () => void;
};
