import { useEffect, useState } from "react";
import { subscribeSpotlight } from "../lib/spotlightSync";

export default function useSpotlight(enabled = true) {
  const [work, setWork] = useState(null);
  useEffect(() => {
    if (!enabled) {
      setWork(null);
      return;
    }
    return subscribeSpotlight(setWork);
  }, [enabled]);
  return work;
}
