import type { Metadata } from 'next';
import { MyScreens } from '../../ui/screens/my-screens.tsx';

export const metadata: Metadata = { title: 'My Screens' };

export default function Page() {
  return <MyScreens />;
}
