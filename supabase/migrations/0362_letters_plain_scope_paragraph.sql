-- 0362_letters_plain_scope_paragraph.sql
--
-- WHY. PJ (2026-12-19): one long paragraph "shows up in damn near every email
-- draft". Every auto-written letter listed five compound classes as "a family
-- of products" called kratom. It read like a lab report, and it counted
-- synthetics as kratom, which our own letter check refuses.
--
-- WHAT. Swaps that passage for two or three plain sentences in each of the
-- seven campaign_templates rows, and in the campaign letters already saved from
-- them that are live or waiting for review. Exact text only, so a letter someone
-- has edited is left alone. Ended campaigns keep the letter that was sent.
-- Still neutral (owner, 2026-05-14): no line says whether the leaf or 7-OH
-- should be legal. The words match scripts/lib/letter-scope.mjs, and
-- tests/letter-scope.test.ts holds the two together.
--
-- ROLLBACK: run the same replaces with the two texts swapped.

create temporary table letter_swap (ord int, old_text text, new_text text) on commit drop;

insert into letter_swap (ord, old_text, new_text) values
  -- The default letter (state bills and general news)
  (1, $t$Effective kratom policy depends on which products it targets. "Kratom" today refers to a family of products with significantly different chemistry: natural leaf, mitragynine, 7-hydroxymitragynine (as a trace natural alkaloid AND as a concentrated product), pseudoindoxyl, and synthetic / semi-synthetic analogues. The right policy may differ for each.$t$,
   $t$Kratom is the leaf of a tree. Some of what is sold under the kratom name is something else: concentrated or lab-made 7-hydroxymitragynine (7-OH). A law written for one can easily catch the other.$t$),
  -- City ordinances
  (2, $t$Kratom is not a single substance. Policy language often refers to it as one thing, but the science and the marketplace recognize at least five distinct classes:
- Natural leaf kratom (the unmodified plant)
- Mitragynine (the dominant natural alkaloid)
- 7-hydroxymitragynine (a trace natural alkaloid often concentrated or isolated in modern products)
- Mitragynine pseudoindoxyl (an oxidation metabolite)
- Synthetic / semi-synthetic alkaloid analogues

Each has a different pharmacology, history of use, and risk profile. Policy that treats them as identical can either over-restrict (capturing traditional plant use that has decades of relatively safe consumption data) or under-restrict (leaving concentrated or synthetic products under-regulated).

I respectfully ask that any local action explicitly state which of these classes it targets, what testing or labeling standards apply, and what public process led to the decision.$t$,
   $t$Kratom is a plant. Shops also sell concentrated and lab-made 7-hydroxymitragynine (7-OH) under the same name, and that is a different product. An ordinance that treats them as one thing can end up doing more, or less, than you intend.

I respectfully ask that any local action say which products it covers, what testing or labeling standards apply, and how the decision was reached.$t$),
  -- Board of pharmacy hearings
  (3, $t$I respectfully ask the Board to make explicit which products are within scope of any proposed action. Kratom-related products on the US market today include the natural leaf, mitragynine, 7-hydroxymitragynine in concentrated form, mitragynine pseudoindoxyl, and synthetic / semi-synthetic alkaloid analogues. These differ in pharmacology, history, and risk.$t$,
   $t$I respectfully ask the Board to say which products any proposed action covers. Natural kratom leaf is one product. Concentrated or lab-made 7-hydroxymitragynine (7-OH) is another, even when the label says kratom. A rule that doesn't say which one it covers can reach much further than intended.$t$),
  -- State enforcement
  (4, $t$I respectfully request that the agency clarify exactly which products and compounds the enforcement covers. "Kratom" as a category includes the natural leaf, mitragynine, 7-hydroxymitragynine in concentrated forms, mitragynine pseudoindoxyl, and synthetic analogues — each pharmacologically distinct. Enforcement language that does not specify which of these is in scope creates regulatory uncertainty for consumers, retailers, and downstream policy.

I take no position in this letter on whether the underlying restriction is correct — I am asking for clarity on what it actually covers, the evidence supporting that scope, and how it was decided.$t$,
   $t$I respectfully ask the agency to say exactly which products the action covers. Natural kratom leaf and concentrated 7-hydroxymitragynine (7-OH) are often sold side by side under the same name, but they are not the same product. When an action doesn't say which one it means, shops and customers are left guessing.

I take no position in this letter on whether the restriction is right. I am asking what it covers, what evidence supports it, and how it was decided.$t$),
  -- FDA actions
  (5, $t$I respectfully request the FDA clarify which specific kratom products and compounds the action covers. The category includes natural leaf, mitragynine, 7-hydroxymitragynine in concentrated forms, mitragynine pseudoindoxyl, and synthetic analogues — each pharmacologically distinct and used differently. Language that does not specify scope creates downstream regulatory uncertainty across states.

I take no position in this letter on the underlying restriction — I am asking that the agency make the scope, evidence, and rationale public.$t$,
   $t$I respectfully ask the FDA to say exactly which products the action covers. Natural kratom leaf and concentrated 7-hydroxymitragynine (7-OH) are often sold side by side under the same name, but they are not the same product. When an action doesn't say which one it means, shops and customers are left guessing.

I take no position in this letter on the restriction itself. I am asking the agency to make its scope, evidence and reasoning public.$t$),
  -- DEA actions
  (6, $t$I respectfully request the agency clarify exactly which compounds and product forms are within scope. The category labeled "kratom" includes natural leaf, mitragynine, 7-hydroxymitragynine in concentrated forms, mitragynine pseudoindoxyl, and synthetic alkaloid analogues, each distinct in pharmacology and risk.

I take no position in this letter on the underlying scheduling — I ask that the action be specific about scope, cite its evidence, and make the rationale publicly available.$t$,
   $t$I respectfully ask the agency to say exactly which products the action covers. Natural kratom leaf and concentrated 7-hydroxymitragynine (7-OH) are often sold side by side under the same name, but they are not the same product. When an action doesn't say which one it means, shops and customers are left guessing.

I take no position in this letter on the scheduling itself. I am asking the agency to make its scope, evidence and reasoning public.$t$),
  -- Agency rules
  (7, $t$"Kratom" covers products with different chemistry: the natural leaf, mitragynine, 7-hydroxymitragynine in concentrated form, mitragynine pseudoindoxyl, and synthetic or semi-synthetic analogues. A rule that does not say which of these it covers can reach far beyond what its authors intend.$t$,
   $t$Natural kratom leaf is one product. Concentrated or lab-made 7-hydroxymitragynine (7-OH) is another, even when the label says kratom. A rule that doesn't say which one it covers can reach much further than intended.$t$);

do $$
declare
  r record;
  n int;
begin
  for r in select * from letter_swap order by ord loop
    update public.campaign_templates
       set body_template = replace(body_template, r.old_text, r.new_text), updated_at = now()
     where position(r.old_text in body_template) > 0;
    update public.campaigns
       set body_template = replace(body_template, r.old_text, r.new_text)
     where (active or review_state = 'pending_review')
       and position(r.old_text in body_template) > 0;
    get diagnostics n = row_count;
    raise notice 'letter swap %: % campaign letters', r.ord, n;
  end loop;

  select count(*) into n from public.campaign_templates where body_template ilike '%pseudoindoxyl%';
  if n > 0 then
    raise exception 'letter swap missed % template(s)', n;
  end if;
end;
$$;
