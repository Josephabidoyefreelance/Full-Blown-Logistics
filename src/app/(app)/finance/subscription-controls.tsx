'use client';

import { useRef } from 'react';
import SubscriptionActivation from './subscription-activation';
import SubscriptionDeactivation from './subscription-deactivation';
import CustomerAccountControl from './customer-account-control';

type Props = {
  companyId: string;
  companyName: string;
  currentPlan: string;
  suspended: boolean;
  userId?: string;
  accountLabel: string;
};

export default function SubscriptionControls(props: Props) {
  const activation = useRef<HTMLDivElement>(null);
  const account = useRef<HTMLDivElement>(null);
  const suspension = useRef<HTMLDivElement>(null);

  function selectAction(action: string) {
    if (action === 'activate') {
      activation.current?.querySelector('button')?.click();
    } else if (action === 'suspend') {
      suspension.current?.querySelector('button')?.click();
    } else if (action === 'ban' || action === 'unban') {
      const buttons = account.current?.querySelectorAll<HTMLButtonElement>(':scope > div > button');
      buttons?.[action === 'ban' ? 0 : 1]?.click();
    }
  }

  return (
    <div className="min-w-[160px] text-left">
      <select
        aria-label={'Subscription controls for ' + props.companyName}
        value=""
        onChange={event => selectAction(event.target.value)}
        className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-medium dark:border-neutral-700 dark:bg-neutral-900"
      >
        <option value="">Select action</option>
        <option value="activate">Manual activation / change package</option>
        <option value="suspend">
          {props.suspended ? 'Resume subscription' : 'Suspend subscription'}
        </option>
        {props.userId && <option value="ban">Ban owner</option>}
        {props.userId && <option value="unban">Unban owner</option>}
      </select>

      <div ref={activation} className="[&>button]:hidden">
        <SubscriptionActivation
          companyId={props.companyId}
          companyName={props.companyName}
          currentPlan={props.currentPlan}
          suspended={props.suspended}
        />
      </div>

      <div ref={suspension} className="[&>button]:hidden">
        <SubscriptionDeactivation
          companyId={props.companyId}
          companyName={props.companyName}
          suspended={props.suspended}
        />
      </div>

      {props.userId && (
        <div ref={account} className="[&>div]:hidden">
          <CustomerAccountControl
            userId={props.userId}
            accountLabel={props.accountLabel}
          />
        </div>
      )}
    </div>
  );
}