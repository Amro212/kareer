import './styles.css';
import { mountSite } from './bootstrap';
import { AtsResumeCheckerPage } from './checker/page';
import { setMotionMode, setFlowSettings } from '@/lib/cojeev-motion/settings';

setMotionMode('subtle');
setFlowSettings({ variant: 'comet', hover: true, speed: 0.85, intensity: 1.75, hoverStrength: 0.75 });
mountSite(<AtsResumeCheckerPage />);
