import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

/* Each test renders <App /> fresh; without this the previous render stays
   in the document and every getBy* query finds duplicates. */
afterEach(cleanup);

/* jsdom has no canvas and no Web Audio. The components under test only
   ever call these for drawing and preview, both of which are side effects
   we do not assert on — so a null-object stub is enough and keeps the
   component tests from needing a real browser. */
HTMLCanvasElement.prototype.getContext = () => ({
  setTransform(){}, clearRect(){}, beginPath(){}, moveTo(){}, lineTo(){},
  stroke(){}, fillRect(){}, fillText(){}, setLineDash(){},
  set fillStyle(_v){}, set strokeStyle(_v){}, set font(_v){},
});
