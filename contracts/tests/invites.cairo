// CircleVaultV2 invites (docs/CONTRACT_INTERFACE.md, "Proposed V2"): organizer-signed tickets with
// an epoch and an expiry, revocation and a rejected list. Everything else in V2 is CircleVault.
use savings_circle::circle_vault_v2::CircleVaultV2;
use savings_circle::interfaces::{
    ICircleFactoryDispatcher, ICircleFactoryDispatcherTrait, ICircleVaultDispatcher,
    ICircleVaultDispatcherTrait, ICircleVaultSafeDispatcher, ICircleVaultSafeDispatcherTrait,
    IInvitesDispatcher, IInvitesDispatcherTrait, IInvitesSafeDispatcher,
    IInvitesSafeDispatcherTrait, InviteTicket, PeriodKind, Phase,
};
use snforge_std::signature::stark_curve::{StarkCurveKeyPairImpl, StarkCurveSignerImpl};
use snforge_std::signature::{KeyPair, KeyPairTrait, SignerTrait};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, EventSpyAssertionsTrait, declare, spy_events,
    start_cheat_caller_address, start_cheat_chain_id_global, stop_cheat_caller_address,
};
use starknet::ContractAddress;
use crate::common::{
    C, DAY, Env, FUNDS, T0, WEEK, addr, cheat, deploy_token, err, fund, m, propose_and_confirm,
    start_now, warp,
};

const ORGANIZER_SECRET: felt252 = 0x5ec2e7c0ffee;
const TICKET_LIFETIME: u64 = 30 * 86400;

#[derive(Drop, Copy)]
struct V2 {
    e: Env,
    invites: IInvitesDispatcher,
    safe: IInvitesSafeDispatcher,
}

fn organizer_keys() -> KeyPair<felt252, felt252> {
    KeyPairTrait::<felt252, felt252>::from_secret_key(ORGANIZER_SECRET)
}

// A Forming V2 circle through the unchanged factory; the organizer m(1) is a test SRC-6 account.
// Members m(1)..m(n) join (the organizer without a ticket, the others with one) and are approved.
fn forming_v2(n: u32) -> V2 {
    warp(T0);
    let token = deploy_token(false);
    let vault_class = declare("CircleVaultV2").unwrap().contract_class();
    let (factory, _) = declare("CircleFactory")
        .unwrap()
        .contract_class()
        .deploy(@array![(*vault_class.class_hash).into(), token.into()])
        .unwrap();
    let organizer = m(1);
    declare("MockAccount")
        .unwrap()
        .contract_class()
        .deploy_at(@array![organizer_keys().public_key], organizer)
        .unwrap();
    start_cheat_caller_address(factory, organizer);
    let vault = ICircleFactoryDispatcher { contract_address: factory }
        .create_circle(n.try_into().unwrap(), C, PeriodKind::Weekly);
    stop_cheat_caller_address(factory);
    let e = Env {
        vault: ICircleVaultDispatcher { contract_address: vault },
        safe: ICircleVaultSafeDispatcher { contract_address: vault },
        token,
        factory,
        organizer,
        n,
        c: C,
    };
    let v = V2 {
        e,
        invites: IInvitesDispatcher { contract_address: vault },
        safe: IInvitesSafeDispatcher { contract_address: vault },
    };
    cheat(@e, organizer);
    e.vault.request_join();
    e.vault.approve_member(organizer);
    fund(@e, organizer, FUNDS);
    for i in 2..n + 1 {
        cheat(@e, m(i));
        request(@v, m(i));
        cheat(@e, organizer);
        e.vault.approve_member(m(i));
        fund(@e, m(i), FUNDS);
    }
    v
}

fn ticket(v: @V2, applicant: ContractAddress) -> InviteTicket {
    InviteTicket {
        vault: *v.e.vault.contract_address,
        applicant,
        epoch: (*v.invites).invite_epoch(),
        expires_at: T0 + TICKET_LIFETIME,
    }
}

fn sign(v: @V2, t: InviteTicket) -> Array<felt252> {
    let (r, s) = organizer_keys().sign((*v.invites).invite_hash(t)).unwrap();
    array![r, s]
}

// request_join_with_ticket with a fresh valid ticket, as the currently cheated caller.
fn request(v: @V2, applicant: ContractAddress) {
    let t = ticket(v, applicant);
    (*v.invites).request_join_with_ticket(t, sign(v, t).span());
}

#[feature("safe_dispatcher")]
fn request_safe(v: @V2, applicant: ContractAddress) -> Result<(), Array<felt252>> {
    let t = ticket(v, applicant);
    (*v.safe).request_join_with_ticket(t, sign(v, t).span())
}

fn as_(v: @V2, who: ContractAddress) {
    cheat(v.e, who);
}

#[test]
#[feature("safe_dispatcher")]
fn members_join_with_a_ticket_and_only_the_organizer_without_one() {
    let v = forming_v2(3);
    assert_eq!(v.e.vault.approved_count(), 3);
    // Without a ticket, anyone but the organizer is refused.
    as_(@v, addr(777));
    assert_eq!(err(v.e.safe.request_join()), 'BAD_TICKET');
    let t = ticket(@v, addr(777));
    let sig = sign(@v, t);
    as_(@v, addr(776));
    assert_eq!(err(v.safe.request_join_with_ticket(t, sig.span())), 'BAD_TICKET');
    as_(@v, addr(777));
    v.invites.request_join_with_ticket(t, sig.span());
    assert!(v.e.vault.is_pending(addr(777)));
    // The organizer may also use the ticket entry point, with any ticket.
    as_(@v, v.e.organizer);
    v.e.vault.remove_member(v.e.organizer);
    let empty = InviteTicket { vault: addr(0), applicant: addr(0), epoch: 0, expires_at: 0 };
    v.invites.request_join_with_ticket(empty, array![].span());
    assert!(v.e.vault.is_pending(v.e.organizer));
}

#[test]
#[feature("safe_dispatcher")]
fn a_request_without_a_valid_ticket_reverts_bad_ticket() {
    let v = forming_v2(2);
    as_(@v, addr(778));
    let good = ticket(@v, addr(778));
    let sig = sign(@v, good);
    // No signature, a one-felt signature, an oversized one and a tampered one.
    assert_eq!(err(v.safe.request_join_with_ticket(good, array![].span())), 'BAD_TICKET');
    assert_eq!(err(v.safe.request_join_with_ticket(good, array![*sig.at(0)].span())), 'BAD_TICKET');
    let mut long: Array<felt252> = array![];
    for _ in 0..129_u32 {
        long.append(1);
    }
    assert_eq!(err(v.safe.request_join_with_ticket(good, long.span())), 'BAD_TICKET');
    let tampered = array![*sig.at(0), *sig.at(1) + 1];
    assert_eq!(err(v.safe.request_join_with_ticket(good, tampered.span())), 'BAD_TICKET');
    // Another vault's ticket, or an edited ticket under the original signature.
    let other = InviteTicket { vault: addr(123), ..good };
    assert_eq!(err(v.safe.request_join_with_ticket(other, sign(@v, other).span())), 'BAD_TICKET');
    let longer = InviteTicket { expires_at: good.expires_at + DAY, ..good };
    assert_eq!(err(v.safe.request_join_with_ticket(longer, sig.span())), 'BAD_TICKET');
    // A signature by any other key.
    let stranger = KeyPairTrait::<felt252, felt252>::from_secret_key(0xbad);
    let (r, s) = stranger.sign(v.invites.invite_hash(good)).unwrap();
    assert_eq!(err(v.safe.request_join_with_ticket(good, array![r, s].span())), 'BAD_TICKET');
    assert!(!v.e.vault.is_pending(addr(778)));
    // The genuine ticket still works.
    v.invites.request_join_with_ticket(good, sig.span());
    assert!(v.e.vault.is_pending(addr(778)));
}

#[test]
#[feature("safe_dispatcher")]
fn a_ticket_expires_at_its_time() {
    let v = forming_v2(2);
    let t = ticket(@v, addr(779));
    let sig = sign(@v, t);
    warp(T0 + TICKET_LIFETIME);
    as_(@v, addr(779));
    v.invites.request_join_with_ticket(t, sig.span());
    v.e.vault.leave();
    warp(T0 + TICKET_LIFETIME + 1);
    assert_eq!(err(v.safe.request_join_with_ticket(t, sig.span())), 'BAD_TICKET');
}

#[test]
#[feature("safe_dispatcher")]
fn revoking_invites_stops_every_old_ticket() {
    let v = forming_v2(2);
    let old = ticket(@v, addr(781));
    let old_sig = sign(@v, old);
    as_(@v, addr(781));
    v.invites.request_join_with_ticket(old, old_sig.span());
    as_(@v, v.e.organizer);
    let mut spy = spy_events();
    v.invites.revoke_invites();
    assert_eq!(v.invites.invite_epoch(), 1);
    spy
        .assert_emitted(
            @array![
                (
                    v.e.vault.contract_address,
                    CircleVaultV2::Event::InvitesRevoked(
                        CircleVaultV2::InvitesRevoked { epoch: 1 }
                    ),
                ),
            ],
        );
    // Earlier requests stay pending; the old link no longer works; a new one does.
    assert!(v.e.vault.is_pending(addr(781)));
    as_(@v, addr(781));
    v.e.vault.leave();
    assert_eq!(err(v.safe.request_join_with_ticket(old, old_sig.span())), 'BAD_TICKET');
    request(@v, addr(781));
    assert!(v.e.vault.is_pending(addr(781)));
}

#[test]
#[feature("safe_dispatcher")]
fn only_the_organizer_revokes_and_only_while_forming() {
    let v = forming_v2(2);
    as_(@v, m(2));
    assert_eq!(err(v.safe.revoke_invites()), 'ORGANIZER_ONLY');
    propose_and_confirm(@v.e, WEEK);
    start_now(@v.e);
    as_(@v, v.e.organizer);
    assert_eq!(err(v.safe.revoke_invites()), 'WRONG_PHASE');
    as_(@v, addr(785));
    assert_eq!(err(request_safe(@v, addr(785))), 'WRONG_PHASE');
    assert_eq!(v.e.vault.phase(), Phase::Active);
}

#[test]
#[feature("safe_dispatcher")]
fn a_rejected_address_stays_rejected_but_a_withdrawn_one_may_return() {
    let v = forming_v2(2);
    let spammer = addr(783);
    as_(@v, spammer);
    request(@v, spammer);
    as_(@v, v.e.organizer);
    v.e.vault.reject_request(spammer);
    assert!(v.invites.is_rejected(spammer));
    as_(@v, spammer);
    assert_eq!(err(request_safe(@v, spammer)), 'REJECTED');
    // Even after a revocation and with a brand-new ticket.
    as_(@v, v.e.organizer);
    v.invites.revoke_invites();
    as_(@v, spammer);
    assert_eq!(err(request_safe(@v, spammer)), 'REJECTED');
    // Withdrawing one's own request is not a rejection.
    let shy = addr(784);
    as_(@v, shy);
    request(@v, shy);
    v.e.vault.leave();
    assert!(!v.invites.is_rejected(shy));
    request(@v, shy);
    assert!(v.e.vault.is_pending(shy));
}

#[test]
fn the_rest_of_the_lifecycle_is_unchanged() {
    // A V2 circle starts and pays out exactly like V1: the join rule is the only difference.
    let v = forming_v2(2);
    propose_and_confirm(@v.e, WEEK);
    start_now(@v.e);
    assert_eq!(v.e.vault.phase(), Phase::Active);
    assert_eq!(v.e.vault.size(), 2);
}

#[test]
fn the_ticket_hash_is_the_snip12_hash_starknet_js_computes() {
    // Fixed vector shared with app/src/lib/__tests__/inviteTicket.test.ts (starknet.js
    // typedData.getMessageHash): vault 0x1234, applicant 0x3ea, epoch 7, expires_at 1700086400,
    // signer = the organizer m(1) = 0x3e9, chain SN_SEPOLIA, domain 'Circle Invite' / 'v1' /
    // revision 1.
    let v = forming_v2(2);
    start_cheat_chain_id_global('SN_SEPOLIA');
    let t = InviteTicket {
        vault: addr(0x1234), applicant: addr(0x3ea), epoch: 7, expires_at: 1700086400,
    };
    assert_eq!(v.e.organizer, addr(0x3e9));
    assert_eq!(v.invites.invite_hash(t), INVITE_VECTOR_HASH);
}

const INVITE_VECTOR_HASH: felt252 =
    0x4491fac0edb83e5813de343bd657ce5d50de194b97c7aff8ee3f87efe0f47b;
