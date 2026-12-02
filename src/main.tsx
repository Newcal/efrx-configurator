import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { App } from './ui/App';
import { vehicle } from './vehicle/vehicle';
import { edits } from './ui/edits';
import { UpdateToast, watchForUpdates } from './ui/UpdateToast';
import { BugDialog, startBugRecorder } from './ui/BugReport';
import { WhatsNew, checkWhatsNew } from './ui/WhatsNew';

startBugRecorder();
checkWhatsNew();
import './styles.css';

interface BeforeInstallPromptEvent extends Event { prompt: () => Promise<void> }

function Root() {
  const [offlineReady, setOfflineReady] = useState(false);
  const [install, setInstall] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (__SINGLE__ || __EMBED__ || !('serviceWorker' in navigator) || location.protocol === 'file:') return;
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = './manifest.webmanifest';
    document.head.appendChild(link);
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.href = './icons/favicon.png';
    document.head.appendChild(icon);
    navigator.serviceWorker.register('./sw.js').then(reg => {
      const ready = () => setOfflineReady(true);
      if (reg.active) ready();
      navigator.serviceWorker.ready.then(ready);
      watchForUpdates(reg);
    }).catch(() => setOfflineReady(false));
    const onPrompt = (e: Event) => { e.preventDefault(); setInstall(e as BeforeInstallPromptEvent); };
    addEventListener('beforeinstallprompt', onPrompt);
    return () => removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (vehicle.connected.value && Object.keys(edits.value).length) { e.preventDefault(); e.returnValue = ''; }
    };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, []);

  return (
    <>
      <App offlineReady={offlineReady} installPrompt={install ? () => { void install.prompt(); setInstall(null); } : null} />
      <UpdateToast />
      <BugDialog />
      <WhatsNew />
    </>
  );
}

render(<Root />, document.getElementById('app')!);
