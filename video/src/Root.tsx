import { Composition } from "remotion";
import { HowItWorks, TOTAL } from "./HowItWorks";

export const Root = () => (
  <Composition id="HowItWorks" component={HowItWorks} durationInFrames={TOTAL} fps={30} width={1920} height={1080} />
);
