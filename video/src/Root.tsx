import { Composition } from "remotion";
import { FEATURES_TOTAL, Features } from "./Features";
import { HowItWorks, TOTAL } from "./HowItWorks";

export const Root = () => (
  <>
    <Composition id="Features" component={Features} durationInFrames={FEATURES_TOTAL} fps={30} width={1920} height={1080} />
    <Composition id="HowItWorks" component={HowItWorks} durationInFrames={TOTAL} fps={30} width={1920} height={1080} />
  </>
);
