import { setBorrowedClipCloth, setOwnClipCloth, type WorkbenchState } from '../store';
import { SwitchField } from './ControlFields';
import { useWorkbench } from './hooks';
import { useMessages } from './messages';

// What a switch the user has not set stands at: as the character looked at has it
const byDefault = ({ characters, subjectId }: WorkbenchState) =>
  characters.find(({ assetId }) => assetId === subjectId)?.clothByDefault ?? false;

/** Whether the bone cloth is simulated under a character's own clips. */
export function OwnClothSwitch() {
  const on = useWorkbench((state) => state.layout.ownClipsCloth ?? byDefault(state));
  const t = useMessages().character;
  return <SwitchField label={t.ownCloth} checked={on} onCheckedChange={setOwnClipCloth} />;
}

/** Whether it is under clips from other characters and motion files. */
export function BorrowedClothSwitch() {
  const on = useWorkbench((state) => state.layout.borrowedClipsCloth ?? byDefault(state));
  const t = useMessages().character;
  return <SwitchField label={t.cloth} checked={on} onCheckedChange={setBorrowedClipCloth} />;
}
