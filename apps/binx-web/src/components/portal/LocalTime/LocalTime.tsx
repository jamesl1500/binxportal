/**
 * LocalTime.tsx
 *
 * A timestamp in the *viewer's* timezone: meeting-style ("Today, 3:00 PM")
 * unless given another `format`.
 * The server can't know it, so the server render leaves the text empty and
 * the browser fills it in right after hydration — useSyncExternalStore's
 * server snapshot keeps the two renders matching.
 *
 * @module apps/binx-web/src/components/portal/LocalTime/LocalTime.tsx
 * @author Binx Portal
 */
"use client";

import { useSyncExternalStore } from "react";

import { formatMeetingTime } from "@/lib/portal-insights";

const subscribe = () => () => {};

const meetingTime = (iso: string) => formatMeetingTime(iso, new Date());

interface LocalTimeProps {
  iso: string;
  className?: string;
  format?: (iso: string) => string;
}

const LocalTime = ({ iso, className, format = meetingTime }: LocalTimeProps) => {
  const isClient = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return (
    <time dateTime={iso} className={className}>
      {isClient ? format(iso) : null}
    </time>
  );
};

export default LocalTime;
