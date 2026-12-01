import { LayoutAnimation, reduceMotion } from "nsh";

export const controlMotion = "motion-safe:transition-colors motion-safe:duration-120";
export const layoutMotion = () => {
  if (!reduceMotion()) LayoutAnimation.configureNext(LayoutAnimation.create(160, "easeInEaseOut", "opacity"));
};
