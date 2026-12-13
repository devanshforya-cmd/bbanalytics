'use client';

import { useEffect, useState } from 'react';
import { db } from '@/lib/db/db-service';

/**
 * "Team" selector for staff lists (Beat plan, Weekly routes, ...). It offers only the teams that
 * have someone the signed-in person can see, and draws nothing when there are none, so people
 * without teams never see a control that does nothing. The value 'ALL' means every team.
 */
export default function TeamFilter({ value, onChange, id, label = 'Team', className = '' }: {
  value: string;
  onChange: (teamId: string) => void;
  id?: string;
  label?: string;
  className?: string;
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const refresh = () => setTick((n) => n + 1);
    window.addEventListener('bb-db-updated', refresh);
    return () => window.removeEventListener('bb-db-updated', refresh);
  }, []);
  const teams = db.getTeams();
  if (!teams.length) return null;
  return (
    <label className={`flex items-center gap-2 text-[13px] text-slate-500 ${className}`} htmlFor={id}>
      {label}
      <select id={id} value={teams.some((team) => team.id === value) ? value : 'ALL'} onChange={(event) => onChange(event.target.value)}
        className="h-9 rounded-lg border border-black/[0.08] bg-white px-3 text-slate-800">
        <option value="ALL">All teams</option>
        {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
      </select>
    </label>
  );
}
