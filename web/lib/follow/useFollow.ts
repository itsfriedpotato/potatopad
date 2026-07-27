"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useSignMessage } from "wagmi";
import { signAction } from "@/lib/feedback/sign";

interface FollowState {
  followers: number;
  following: number;
  isFollowing: boolean;
}

/**
 * Follow state for one creator profile, plus follow()/unfollow() actions.
 *
 * The query key includes the connected viewer, so connecting/switching wallets
 * refetches `isFollowing` instead of serving a stale `false`. Actions sign a
 * gasless governance message (reusing the feedback board's signAction rail) whose
 * subject is the followee address, POST it, then invalidate the query.
 */
export function useFollow(profileAddress?: string) {
  const key = profileAddress?.toLowerCase();
  const { address: connected } = useAccount();
  const viewer = connected?.toLowerCase();
  const { signMessageAsync } = useSignMessage();
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ["follow", key, viewer ?? null],
    enabled: !!key,
    staleTime: 30_000,
    queryFn: async (): Promise<FollowState> => {
      const url = viewer
        ? `/api/follow?address=${key}&viewer=${viewer}`
        : `/api/follow?address=${key}`;
      const res = await fetch(url);
      // The API degrades to zeros rather than erroring, but stay defensive.
      if (!res.ok) return { followers: 0, following: 0, isFollowing: false };
      const json = (await res.json()) as Partial<FollowState>;
      return {
        followers: json.followers ?? 0,
        following: json.following ?? 0,
        isFollowing: json.isFollowing ?? false,
      };
    },
  });

  const mutation = useMutation({
    mutationFn: async (action: "follow" | "unfollow"): Promise<FollowState> => {
      if (!connected) throw new Error("Connect your wallet first");
      if (!key) throw new Error("No profile to follow");
      if (connected.toLowerCase() === key) throw new Error("You cannot follow yourself");

      const { nonce, issuedAt, signature } = await signAction(
        connected,
        action,
        key, // subject = followee address
        (message) => signMessageAsync({ message }),
      );

      const res = await fetch("/api/follow", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: connected, followee: key, action, nonce, issuedAt, signature }),
      });
      const json = (await res.json()) as Partial<FollowState> & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Could not update follow");
      return {
        followers: json.followers ?? 0,
        following: json.following ?? 0,
        isFollowing: json.isFollowing ?? action === "follow",
      };
    },
    onSuccess: (state) => {
      qc.setQueryData(["follow", key, viewer ?? null], state);
      qc.invalidateQueries({ queryKey: ["follow", key] });
    },
  });

  return {
    followers: query.data?.followers ?? 0,
    following: query.data?.following ?? 0,
    isFollowing: query.data?.isFollowing ?? false,
    isLoading: query.isLoading,
    isPending: mutation.isPending,
    error: mutation.error as Error | null,
    follow: () => mutation.mutateAsync("follow"),
    unfollow: () => mutation.mutateAsync("unfollow"),
  };
}
