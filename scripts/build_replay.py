"""Recompute all fixed test and development pairs before accepting any public replay."""
import argparse
import base64
import csv
from io import BytesIO, StringIO
import json
from pathlib import Path

import cv2

from scripts.benchmark_a2 import (PLAN, ROOT, baseline, decode, digest, groups, match,
                                 predict, registration, summarize)


EXPECTED = {
    'dev': ('459b7e0e19c216bee595cbfea2dcec4e7d6393f46e21c0bec2f2084efd3bd6b2',
            '269077e424402575a6a67a46eab9b3da7a4695bf7ec717edab50b194c1353739'),
    'test': ('595108608ee8d851cd87362fcd03917d5de242dde4d77255d1ade75ba7ffc8e2',
             'cc10dbf63b573343b889538b449b2b0828401efce0e059e9f2cd1d4a33908e6e'),
}
SELECT = {'4101-shift-pair', '4101-rotation-pair', '4101-aligned-glare',
          '3101-aligned-faint', '4101-aligned-pair'}


def png(image):
    ok, encoded = cv2.imencode('.png', image)
    if not ok:
        raise ValueError('Cannot encode synthetic image')
    return 'data:image/png;base64,' + base64.b64encode(encoded).decode('ascii')


def replay(plan, split, cases):
    manifest, rows = [], []
    variants = {'default': {}}
    if split == 'dev':
        variants.update(plan['dev_only'])
    for images, label in groups(plan, split):
        key = label['id']
        manifest.append(label)
        ref, sample = [decode(BytesIO(buf))[1] for buf in images]
        ref.flags.writeable = sample.flags.writeable = False
        if key in SELECT:
            cases[key] = dict(ref=png(ref),sample=png(sample),truth=label['truth'],runs={})
        for variant, patch in variants.items():
            config = baseline.Config(**(plan['baseline'] | patch))
            for name,limits in [('A',None), ('B',registration.Limits(**plan['registration']))]:
                method = name + '-' + variant
                record, result, _ = predict(ref,sample,config,limits)
                record.pop('algorithm_ms')
                boxes = [x['bbox'] for x in record['predictions']]
                row = dict(id=key,method=method,condition=label['condition'],**record,
                           **match(boxes,label['truth'],plan['iou']))
                rows.append(row)
                if key in SELECT and variant != 'kernel1':
                    cases[key]['runs'][method] = dict(
                        boxes=boxes,verdict=row['verdict'],reason=row['reason'],
                        tp=len(row['matches']),fp=len(row['fp_indices']),fn=len(row['fn_indices']),
                        diff=png(result.diff) if result else None,
                        shift=record.get('registration',{}).get('shift_xy'))
    fingerprints = digest(manifest), digest(rows)
    print(split, len(manifest), 'pairs,',len(rows),'runs',*fingerprints)
    if fingerprints != EXPECTED[split]:
        raise ValueError(f'{split} 结果与冻结实验不一致。核对依赖、CPU 架构和算法配置。')
    for method in sorted({x['method'] for x in rows}):
        for condition in ['all', *plan['conditions']]:
            subset = [r for r in rows if r['method']==method and condition in ('all',r['condition'])]
            s = summarize(subset)
            yield dict(split=split,method=method,condition=condition,n=s['n'],tp=s['tp'],fp=s['fp'],
                       fn=s['fn'],review=s['verdicts'].get('REVIEW',0))


def build():
    plan = json.loads(PLAN.read_text())
    cases = {}
    totals = [row for split in EXPECTED for row in replay(plan,split,cases)]
    if set(cases) != SELECT:
        raise ValueError('Missing examples')
    stream = StringIO()
    writer = csv.DictWriter(stream, fieldnames=list(totals[0]), lineterminator='\n')
    writer.writeheader()
    writer.writerows(totals)
    js = 'globalThis.MicroSightReplay = '+json.dumps(cases,separators=(',',':'),allow_nan=False)+';\n'
    return {'cases.js':js,'scores.csv':stream.getvalue()}


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, help='Write to a new directory instead of checking demo/')
    args = parser.parse_args()
    artifacts = build()
    if args.out:
        args.out.mkdir(parents=True, exist_ok=False)
        for name, text in artifacts.items():
            (args.out / name).write_bytes(text.encode('utf-8'))
    else:
        for name, text in artifacts.items():
            if (ROOT/'demo'/name).read_bytes()!=text.encode('utf-8'):
                raise ValueError(f'{name} differs from the checked result')
        print('PASS demo/cases.js, demo/scores.csv')
