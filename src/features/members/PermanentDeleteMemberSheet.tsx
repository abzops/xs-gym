import { useMutation } from '@tanstack/react-query';
import { useRef } from 'react';
import { useGym } from '../../app/gym';
import { Notice, Sheet } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { rpc } from '../../lib/supabase';
import type { MemberOverview } from '../../lib/types';
import { tr } from '../../lib/i18n';

/**
 * A single explicit warning replaces typing a member number and reason.
 * The server still checks gym ownership and protects financial/attendance
 * history. Confirmation is recorded in the immutable deletion audit log.
 */
export function PermanentDeleteMemberSheet({ member, onClose, onDeleted }: {
  member: MemberOverview;
  onClose: () => void;
  onDeleted: () => Promise<unknown>;
}) {
  const { gym } = useGym();
  const busy = useRef(false);
  const remove = useMutation({
    mutationFn: () => rpc('permanently_delete_member', {
      p_gym: gym.id,
      p_member: member.id,
      p_member_no: member.member_no,
      p_reason: 'Owner confirmed permanent deletion after warning',
    }),
    onSuccess: async () => {
      await onDeleted();
      onClose();
    },
    onSettled: () => { busy.current = false; },
  });

  const confirm = () => {
    if (busy.current) return;
    busy.current = true;
    remove.mutate();
  };

  return (
    <Sheet title={tr("Delete member?")} onClose={onClose}>
      <div className="stack lg">
        <Notice tone="bad">
          <strong>{tr('Delete {name} permanently?', { name: member.full_name })}</strong> {tr('This cannot be undone.')}
          {' '}{tr('Members with payments, memberships, charges or check-ins must be archived instead so their history remains intact.')}
        </Notice>
        {remove.error && <Notice tone="bad">{errorMessage(remove.error)}</Notice>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" disabled={remove.isPending} onClick={onClose}>{tr("Cancel")}</button>
          <button type="button" className="btn danger" disabled={remove.isPending} onClick={confirm}>
            {remove.isPending ? tr('Deleting…') : tr('Delete permanently')}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
