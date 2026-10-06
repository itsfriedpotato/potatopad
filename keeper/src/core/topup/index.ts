import { isAddress, zeroAddress } from 'viem';
import type { Address } from 'viem';
import type { Action, SemanticVerifier } from '../sender/index.ts';
const TAG = '0x' + '00'.repeat(32);
export function nativeTopup(to: Address, value: bigint): Action {
    if (!isAddress(to) || to === zeroAddress || value <= 0n)
        throw Error('invalid native topup');
    return { module: 'ops', kind: 'native-topup', to, data: '0x', value, targets: [to.toLowerCase()], proof: [{ target: to.toLowerCase(), address: to, topic0: TAG, semantic: JSON.stringify({ version: 1, to: to.toLowerCase(), value: value.toString() }) }] };
}
/** Receipt status proves a journaled, exact signed value transfer. The sender verifies the receipt hash. */
export const nativeTopupVerifier: SemanticVerifier = {
    validate(action, wallet) {
        const expected = nativeTopup(action.to, action.value ?? 0n);
        if (action.module !== 'ops' || action.kind !== 'native-topup' || action.data !== '0x' || action.to.toLowerCase() === wallet.toLowerCase() || JSON.stringify(action.targets) !== JSON.stringify(expected.targets) || JSON.stringify(action.proof) !== JSON.stringify(expected.proof))
            throw Error('native topup descriptor mismatch');
    },
    verify(receipt, proof, kind) {
        const targets = proof.map(p => p.target);
        const ok = kind === 'native-topup' && receipt.status === '0x1' && proof.length === 1 && proof.every(p => {
            try {
                const d = JSON.parse(p.semantic ?? '{}');
                return d.version === 1 && isAddress(d.to) && d.to !== zeroAddress && d.to === p.address.toLowerCase() && d.to === p.target && /^[1-9][0-9]*$/.test(d.value);
            }
            catch {
                return false;
            }
        });
        return { verdict: ok ? 'proved' : receipt.status === '0x1' ? 'no-proof' : 'reverted', proved: ok ? targets : [], unproved: ok ? [] : targets };
    },
};
