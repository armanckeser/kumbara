import { useEffect, useState } from "react";

// The phone layout (bottom sheets, search by the thumb, no checkbox column) is for a touch screen OR a
// narrow window. Touch decides how things are dismissed; width decides whether a side sheet even fits —
// a 390px window with a mouse still can't spare a quarter of its width to a sheet's margin.
const QUERY = "(pointer: coarse), (max-width: 639px)";

export function usePhoneLayout(): boolean {
  const [phone, setPhone] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(QUERY).matches,
  );
  useEffect(() => {
    const list = window.matchMedia(QUERY);
    const onChange = () => setPhone(list.matches);
    onChange();
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, []);
  return phone;
}
