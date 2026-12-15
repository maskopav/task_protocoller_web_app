import { describe, it, expect } from 'vitest';
import { sanitizeCardHtml, sanitizeCustomSpeechTexts, normalizeTitle } from './customSpeechText.js';

describe('sanitizeCardHtml', () => {
  it('keeps strong/em/br without attributes and maps b/i', () => {
    expect(sanitizeCardHtml('<strong class="x">Say</strong> it <em style="color:red">slowly</em>.<br/>Then <b>stop</b> <i>now</i>'))
      .toBe('<strong>Say</strong> it <em>slowly</em>.<br>Then <strong>stop</strong> <em>now</em>');
    expect(sanitizeCardHtml('<b><i>both</i></b>')).toBe('<strong><em>both</em></strong>');
    expect(sanitizeCardHtml('<span style="font-weight:700">w</span> <span style="font-style: italic">s</span>')).toBe('<strong>w</strong> <em>s</em>');
  });

  it('removes event handlers, javascript: links and other tags but keeps their text', () => {
    expect(sanitizeCardHtml('<img src=x onerror=alert(1)>Hi')).toBe('Hi');
    expect(sanitizeCardHtml('<img src="x" onerror="alert(\'>\')">Hi')).toBe('Hi');
    expect(sanitizeCardHtml('<a href="javascript:alert(1)">click</a>')).toBe('click');
    expect(sanitizeCardHtml('<strong onmouseover="x()">b</strong>')).toBe('<strong>b</strong>');
    expect(sanitizeCardHtml('<span><font color=red>t</font></span>')).toBe('t');
  });

  it('drops script/style/svg/iframe/... with their content, and comments', () => {
    expect(sanitizeCardHtml('a<script>alert(1)</script>b')).toBe('ab');
    expect(sanitizeCardHtml('a<style>p{}</style><iframe src=x>i</iframe><object>o</object>b')).toBe('ab');
    expect(sanitizeCardHtml('a<svg onload=alert(1)><circle/></svg>b')).toBe('ab');
    expect(sanitizeCardHtml('a<math><mi>x</mi></math><template><img onerror=x></template><noscript>n</noscript>b')).toBe('ab');
    expect(sanitizeCardHtml('a<!-- <img src=x onerror=alert(1)> -->b')).toBe('ab');
    expect(sanitizeCardHtml('a<script>never closed')).toBe('a');
    expect(sanitizeCardHtml('a<!-- never closed <b>x</b>')).toBe('a');
  });

  it('cannot be tricked by nested or malformed markup', () => {
    expect(sanitizeCardHtml('<scr<script>x</script>ipt>alert(1)</script>')).not.toMatch(/<(?!\/?(strong|em|br)>)/);
    expect(sanitizeCardHtml('<svg><svg></svg><img src=x onerror=1></svg>t')).not.toMatch(/<img|onerror=1>/i);
    expect(sanitizeCardHtml('<img src=x onerror=alert(1)')).toBe('&lt;img src=x onerror=alert(1)');
    // style changes close and reopen the runs, like the editor's normalizeCardHtml
    expect(sanitizeCardHtml('<b>unclosed <i>both')).toBe('<strong>unclosed </strong><strong><em>both</em></strong>');
    expect(sanitizeCardHtml('stray </b> close')).toBe('stray close');
    for (const evil of ['<img/src/onerror=alert(1)>', '<<img src=x onerror=1>>', '<a href=x\nonclick=1>t</a>', '<div/onclick=1>t</div>']) {
      expect(sanitizeCardHtml(evil), evil).not.toMatch(/<(?!\/?(strong|em|br)>)/);
    }
  });

  it('decodes every entity to its character and re-escapes only & < >', () => {
    expect(sanitizeCardHtml('a &lt;b&gt; &amp; c')).toBe('a &lt;b&gt; &amp; c');
    expect(sanitizeCardHtml('x < y > z & w')).toBe('x &lt; y &gt; z &amp; w');
    expect(sanitizeCardHtml('Caf&eacute; &#60;3')).toBe('Café &lt;3');
    expect(sanitizeCardHtml('&copy; &#169; &#xA9; &scaron;&ccaron;&uring; &quot;q&quot; &#39;s&apos; &nbsp;end')).toBe('© © © ščů "q" \'s\' end');
    expect(sanitizeCardHtml('&foo; stays text')).toBe('&amp;foo; stays text');
    expect(sanitizeCardHtml('&amp;lt;bold&amp;gt;x')).toBe('&amp;lt;bold&amp;gt;x'); // author typed "&lt;bold&gt;x"
    expect(sanitizeCardHtml('&#0; &#xD800; &#1114112;')).toBe('\ufffd \ufffd \ufffd');
  });

  it('a card of only entity whitespace is empty', () => {
    for (const c of ['&#32;', '&nbsp;&#160;', '<b>&#x20;</b>', '&#9;&#10;']) expect(sanitizeCardHtml(c), c).toBe('');
  });

  it('turns block boundaries into <br>, collapses whitespace, trims breaks', () => {
    expect(sanitizeCardHtml('<p>one</p><p>two</p>')).toBe('one<br>two');
    expect(sanitizeCardHtml('<div>a</div><ul><li>b</li><li>c</li></ul><h2>d</h2>')).toBe('a<br>b<br>c<br>d');
    expect(sanitizeCardHtml('<br><br><p>  lots   of\n space </p><br>')).toBe('lots of space');
    expect(sanitizeCardHtml('<p><strong>bold para</strong></p><p>x</p>')).toBe('<strong>bold para</strong><br>x');
    expect(sanitizeCardHtml('a<br><br>b')).toBe('a<br><br>b');
  });

  it('returns "" for cards without text', () => {
    for (const c of ['', '<p></p>', '<b> </b>', '<br><br>', '<script>x</script>', null, 3]) expect(sanitizeCardHtml(c)).toBe('');
  });

  it('is idempotent', () => {
    const once = sanitizeCardHtml('<p><b>A</b> &amp; <i>b</i></p><div>c < d</div>');
    expect(sanitizeCardHtml(once)).toBe(once);
  });
});

describe('sanitizeCustomSpeechTexts', () => {
  it('normalizes titles as plain text and sanitizes every card, keeping positions', () => {
    expect(sanitizeCustomSpeechTexts({
      en: { title: '  Say <name>\n now ', instructions: ['<img src=x onerror=1>', '<b>x</b>'] },
      cs: null,
      de: { title: 'T' },
    })).toEqual({
      en: { title: 'Say <name> now', instructions: ['', '<strong>x</strong>'] },
      cs: null,
      de: { title: 'T' },
    });
    expect(normalizeTitle('a\n\tb ')).toBe('a b');
  });
});
