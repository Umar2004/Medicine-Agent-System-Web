"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api-client";
import { useCompanyStore } from "@/stores/company-store";
import type { SessionInfo } from "@/types/entities";

export const SESSION_QUERY_KEY = ["session"] as const;

export function useSession() {
  const hydrated = useHydrated();
  const query = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: () => api.get<SessionInfo>("/api/auth/me"),
    staleTime: 5 * 60 * 1000,
  });
  // The server renders without a session. A page segment that streams in late can hydrate after the session
  // request has resolved, so permission-gated UI (e.g. "Receive stock") would differ from the server HTML →
  // hydration error. Hide the session until hydration is done; it appears on the next render.
  return hydrated ? query : ({ ...query, data: undefined } as typeof query);
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ loggedOut: boolean }>("/api/auth/logout"),
    onSettled: () => {
      queryClient.clear();
      useCompanyStore.getState().setCompanyId(null);
      window.location.assign("/login");
    },
  });
}
