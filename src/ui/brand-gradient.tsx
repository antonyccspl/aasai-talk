import { GradientFill, gradients } from "./gradient";

/** Brand gradient fill for primary actions and selected controls. */
export function BrandGradient({ dark = false }: { dark?: boolean }) {
  return <GradientFill spec={dark ? gradients.brandDark : gradients.brand} />;
}
