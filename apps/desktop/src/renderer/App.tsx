import { AnimatePresence, motion } from 'motion/react';
import { Sidebar } from './components/Frame';
import { Toasts } from './components/ui';
import { FADING } from './lib/motion';
import { useCameraEvents, useShotEvents, useSpokenLanguage } from './lib/queries';
import { useUi, type View } from './lib/store';
import { BackupsView } from './views/BackupsView';
import { BluetoothView } from './views/BluetoothView';
import { CameraView } from './views/CameraView';
import { CollectionView } from './views/CollectionView';
import { InterfaceView } from './views/InterfaceView';
import { LibraryView } from './views/LibraryView';
import { RecoveryDialog } from './views/RecoveryDialog';
import { SettingsView } from './views/SettingsView';
import { ShotsView } from './views/ShotsView';
import { StudioView } from './views/StudioView';
import { WriteSheet } from './views/WriteSheet';

const VIEWS: Record<View, () => React.JSX.Element> = {
  library: LibraryView,
  collection: CollectionView,
  camera: CameraView,
  bluetooth: BluetoothView,
  shots: ShotsView,
  studio: StudioView,
  backups: BackupsView,
  interface: InterfaceView,
  settings: SettingsView,
};

export function App() {
  useCameraEvents();
  useShotEvents();
  useSpokenLanguage();
  const view = useUi((state) => state.view);
  const Current = VIEWS[view];
  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="relative min-w-0 flex-1">
          <AnimatePresence initial={false}>
            <motion.div key={view} className="absolute inset-0" {...FADING}>
              <Current />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <WriteSheet />
      <RecoveryDialog />
      <Toasts />
    </div>
  );
}
