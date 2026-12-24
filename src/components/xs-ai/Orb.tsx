// XS AI orb (XS AI screen spec, section 2): violet, blue and cyan glass that turns slowly; no movement
// when the phone asks for reduced motion. Shared by the tab, the side menu and the Home row. No app words.
import './orb.css';

export function XsOrb({ size }: { size: number }) {
  return <span className="xs-orb" style={{ width: size, height: size }} aria-hidden />;
}
