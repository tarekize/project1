import { useState, useEffect, useCallback, useRef } from "react";
import { supabase, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "@/integrations/supabase/client";

interface TimeTrackingOptions {
  contentType: "chapter" | "quiz" | "exercise";
  contentId: string;
  chapterId?: string;
  autoStart?: boolean;
  saveIntervalMs?: number;
  enabled?: boolean;
}

interface TimeTrackingResult {
  elapsedSeconds: number;
  formattedTime: string;
  isRunning: boolean;
  isPaused: boolean;
  start: () => void;
  pause: () => void;
  resume: () => void;
  reset: () => void;
}

export const formatTime = (seconds: number): string => {
  if (!seconds || seconds < 0) return "0s";

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hours > 0) {
    return `${hours}h ${minutes.toString().padStart(2, "0")}min`;
  }
  if (minutes > 0) {
    return `${minutes}min ${secs.toString().padStart(2, "0")}s`;
  }
  return `${secs}s`;
};

export const useTimeTracking = ({
  contentType,
  contentId,
  chapterId,
  autoStart = true,
  saveIntervalMs = 30000,
  enabled = true,
}: TimeTrackingOptions): TimeTrackingResult => {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);

  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const saveIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const elapsedRef = useRef<number>(0);
  const lastSavedRef = useRef<number>(0);
  const manuallyPausedRef = useRef<boolean>(false);

  // Sync elapsedRef with elapsedSeconds
  useEffect(() => {
    elapsedRef.current = elapsedSeconds;
  }, [elapsedSeconds]);

  // Récupérer le temps déjà passé depuis la BDD
  const fetchInitialTime = useCallback(async () => {
    if (!enabled || !contentId || contentId === "none") {
      setIsInitialized(true);
      return;
    }

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setIsInitialized(true);
        return;
      }

      setUserId(user.id);
      console.debug("useTimeTracking: fetched user", user.id, { contentType, contentId });

      const { data } = await supabase
        .from("time_tracking")
        .select("time_spent_seconds")
        .eq("user_id", user.id)
        .eq("content_type", contentType)
        .eq("content_id", contentId)
        .maybeSingle();

      if (data) {
        console.debug("useTimeTracking: fetched initial time", data.time_spent_seconds);
        setElapsedSeconds(data.time_spent_seconds);
        elapsedRef.current = data.time_spent_seconds;
        lastSavedRef.current = data.time_spent_seconds;
      } else {
        console.debug("useTimeTracking: no initial time, start at 0");
        setElapsedSeconds(0);
        elapsedRef.current = 0;
        lastSavedRef.current = 0;
      }
      setIsInitialized(true);
    } catch (error) {
      console.error("Error fetching initial time:", error);
      setIsInitialized(true);
    }
  }, [contentType, contentId, enabled]);

  // Sauvegarder le temps en BDD
  const saveTime = useCallback(async () => {
    if (!userId || !enabled || !contentId || contentId === "none") return;

    const currentElapsed = elapsedRef.current;
    const additionalSeconds = currentElapsed - lastSavedRef.current;

    if (additionalSeconds <= 0) {
      console.debug("useTimeTracking: nothing to save", { additionalSeconds, currentElapsed, lastSaved: lastSavedRef.current });
      return;
    }

    try {
      console.debug("useTimeTracking: saving time", { userId, contentType, contentId, chapterId, additionalSeconds, currentElapsed });
      await supabase.rpc("upsert_time_tracking", {
        p_user_id: userId,
        p_content_type: contentType,
        p_content_id: contentId,
        p_chapter_id: chapterId || null,
        p_additional_seconds: additionalSeconds,
      });
      lastSavedRef.current = currentElapsed;
      console.debug("useTimeTracking: save successful, lastSavedRef set to", lastSavedRef.current);
    } catch (error) {
      console.error("Error saving time tracking:", error);
    }
  }, [userId, contentType, contentId, chapterId, enabled]);

  // Save using fetch keepalive for unload scenarios
  const saveTimeKeepalive = useCallback(() => {
    if (!userId || !enabled || !contentId || contentId === "none") return;

    const currentElapsed = elapsedRef.current;
    const additionalSeconds = currentElapsed - lastSavedRef.current;
    if (additionalSeconds <= 0) return;

    try {
      const url = `${SUPABASE_URL}/rest/v1/rpc/upsert_time_tracking`;
      const body = JSON.stringify({
        p_user_id: userId,
        p_content_type: contentType,
        p_content_id: contentId,
        p_chapter_id: chapterId || null,
        p_additional_seconds: additionalSeconds,
      });

      // Use fetch with keepalive and proper headers; do NOT assume success (don't update lastSavedRef)
      fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
        },
        body,
        keepalive: true as any,
      }).catch((e) => {
        console.error("useTimeTracking: keepalive fetch error", e);
      });

      console.debug("useTimeTracking: keepalive save attempted (no local lastSavedRef change)", { additionalSeconds, currentElapsed });
    } catch (err) {
      console.error("useTimeTracking: keepalive save failed", err);
    }
  }, [userId, contentType, contentId, chapterId, enabled]);

  // Démarrer le compteur
  const start = useCallback(() => {
    if (!enabled) return;

    // If an interval already exists, don't recreate it
    if (intervalRef.current) return;

    setIsRunning(true);
    setIsPaused(false);
    console.debug("useTimeTracking: start called", { elapsed: elapsedRef.current });

    // Increment every second
    intervalRef.current = setInterval(() => {
      setElapsedSeconds((prev) => {
        const newVal = prev + 1;
        elapsedRef.current = newVal;
        return newVal;
      });
    }, 1000);

    // Save periodically (only one save interval)
    if (!saveIntervalRef.current) {
      saveIntervalRef.current = setInterval(() => {
        saveTime();
      }, saveIntervalMs);
    }
  }, [isRunning, saveIntervalMs, saveTime, enabled]);

  // Pause stops the interval and triggers a save; resume restarts intervals
  const pause = useCallback(async () => {
    manuallyPausedRef.current = true;
    setIsPaused(true);
    setIsRunning(false);

    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (saveIntervalRef.current) {
      clearInterval(saveIntervalRef.current);
      saveIntervalRef.current = null;
    }

    // attempt immediate save
    await saveTime();
    console.debug("useTimeTracking: paused and saved");
  }, [saveTime]);

  const resume = useCallback(() => {
    manuallyPausedRef.current = false;
    if (intervalRef.current) return;

    setIsPaused(false);
    setIsRunning(true);

    intervalRef.current = setInterval(() => {
      setElapsedSeconds((prev) => {
        const newVal = prev + 1;
        elapsedRef.current = newVal;
        return newVal;
      });
    }, 1000);

    if (!saveIntervalRef.current) {
      saveIntervalRef.current = setInterval(() => {
        saveTime();
      }, saveIntervalMs);
    }
    console.debug("useTimeTracking: resumed");
  }, [saveIntervalMs, saveTime]);

  // Réinitialiser
  const reset = useCallback(() => {
    setElapsedSeconds(0);
    setIsRunning(false);
    setIsPaused(false);
    elapsedRef.current = 0;

    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (saveIntervalRef.current) {
      clearInterval(saveIntervalRef.current);
      saveIntervalRef.current = null;
    }
  }, []);

  // Visibility changes are ignored to keep timer running continuously
  useEffect(() => {
    // no-op effect to satisfy lifecycle; nothing to do on visibility change
    return () => { };
  }, []);

  // Initialisation - reset quand le contentId change
  useEffect(() => {
    setIsInitialized(false);
    setIsRunning(false);
    setIsPaused(false);
    elapsedRef.current = 0;
    lastSavedRef.current = 0;
    setElapsedSeconds(0);

    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (saveIntervalRef.current) {
      clearInterval(saveIntervalRef.current);
      saveIntervalRef.current = null;
    }

    fetchInitialTime();
  }, [contentId, fetchInitialTime]);

  // Auto-start après initialisation
  useEffect(() => {
    if (
      autoStart &&
      isInitialized &&
      userId &&
      !isRunning &&
      enabled &&
      contentId &&
      contentId !== "none" &&
      !manuallyPausedRef.current
    ) {
      start();
    }
  }, [autoStart, isInitialized, userId, isRunning, start, enabled, contentId]);

  // Cleanup et sauvegarde finale
  useEffect(() => {
    const handleBeforeUnload = () => {
      // try to persist remaining seconds synchronously
      saveTimeKeepalive();
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
      if (saveIntervalRef.current) {
        clearInterval(saveIntervalRef.current);
      }
      window.removeEventListener("beforeunload", handleBeforeUnload);
      // also attempt one final keepalive save
      saveTimeKeepalive();
    };
  }, [userId, contentType, contentId, chapterId, enabled]);

  return {
    elapsedSeconds,
    formattedTime: formatTime(elapsedSeconds),
    isRunning,
    isPaused,
    start,
    pause,
    resume,
    reset,
  };
};

// Hook pour récupérer les temps de tous les chapitres
export const useChaptersTimes = (chapterIds: string[]) => {
  const [times, setTimes] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchTimes = async () => {
      if (chapterIds.length === 0) {
        setLoading(false);
        return;
      }

      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          setLoading(false);
          return;
        }

        const { data } = await supabase
          .from("time_tracking")
          .select("content_id, time_spent_seconds")
          .eq("user_id", user.id)
          .eq("content_type", "chapter")
          .in("content_id", chapterIds);

        if (data) {
          const timesMap: Record<string, number> = {};
          data.forEach((item) => {
            timesMap[item.content_id] = item.time_spent_seconds;
          });
          setTimes(timesMap);
        }
      } catch (error) {
        console.error("Error fetching chapters times:", error);
      }
      setLoading(false);
    };

    fetchTimes();
  }, [JSON.stringify(chapterIds)]);

  return { times, loading, formatTime };
};

// Hook pour récupérer les temps de tous les exercices d'un chapitre
export const useExercisesTimes = (chapterId: string, exerciseIds: string[]) => {
  const [times, setTimes] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchTimes = async () => {
      if (exerciseIds.length === 0) {
        setLoading(false);
        return;
      }

      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          setLoading(false);
          return;
        }

        const { data } = await supabase
          .from("time_tracking")
          .select("content_id, time_spent_seconds")
          .eq("user_id", user.id)
          .eq("content_type", "exercise")
          .in("content_id", exerciseIds);

        if (data) {
          const timesMap: Record<string, number> = {};
          data.forEach((item) => {
            timesMap[item.content_id] = item.time_spent_seconds;
          });
          setTimes(timesMap);
        }
      } catch (error) {
        console.error("Error fetching exercises times:", error);
      }
      setLoading(false);
    };

    fetchTimes();
  }, [chapterId, JSON.stringify(exerciseIds)]);

  return { times, loading, formatTime };
};
