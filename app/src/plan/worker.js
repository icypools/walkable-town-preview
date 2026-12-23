// Works the plan out away from the page, so the view never freezes while it thinks.
import { checkPlace } from './check.js';
import { buildPlans } from './plan.js';

let place;
self.onmessage = ({ data }) => {
  try {
    if (data.place) place = data.place;
    const verdict = checkPlace(place);
    self.postMessage({ id: data.id, verdict, plans: buildPlans(place, verdict, data.options) });
  } catch (e) {
    self.postMessage({ id: data.id, error: String(e?.stack || e) });
  }
};
