"use client";

import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: {
      /** Said in a notice once the change has been saved. */
      success?: string;
    };
  }
}

function makeQueryClient() {
  return new QueryClient({
    // Above zero, so data loaded on the server is not refetched immediately on the client.
    defaultOptions: { queries: { staleTime: 30_000 } },
    mutationCache: new MutationCache({
      onSuccess: (_data, _variables, _context, mutation) => {
        const message = mutation.meta?.success;
        if (message) toast.success(message);
      },
    }),
  });
}

let browserQueryClient: QueryClient | undefined;

function getQueryClient() {
  // The server must never share a cache between requests.
  if (typeof window === "undefined") return makeQueryClient();
  return (browserQueryClient ??= makeQueryClient());
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={getQueryClient()}>
      <TooltipProvider>{children}</TooltipProvider>
      {/* At the top, so a notice never covers the save button at the foot of a form. */}
      <Toaster position="top-center" closeButton />
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  );
}
