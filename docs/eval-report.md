# Evaluation report

> Recorded run: 2026-12-26, commit `6b1f738`. `scripts/eval.ts` on `fix/audit` now has 40 cases, checks stock and latest-entry fields, and uses rupee tool arguments; this report was not rerun or edited by hand after that audit.

Generated: 2026-12-26T14:12:06.620Z

Synthetic-voice evaluation: input audio was rendered by the pipeline's text-to-speech step, not recorded on a shop microphone. Latency is wall-clock milliseconds around the full utterance handler (speech-to-text, decisions gate, chat tool call, SQLite, translation, voice output).

| # | lang | text | expected tool | got tool | fields ok | ms |
|---:|---|---|---|---|---|---:|
| 1 | hi-IN | रमेश के खाते में 2 किलो आटा लिख दो, 84 रुपये | add_credit_entry | add_credit_entry | ok | 2096 |
| 2 | hi-IN | सुनीता के खाते में 1 लीटर तेल लिख दो | add_credit_entry | add_credit_entry | ok | 1718 |
| 3 | hi-IN | रमेश के खाते में 2 किलो आटा, 84 रुपये, 50 र… | add_credit_entry | add_credit_entry | ok | 1999 |
| 4 | hi-IN | रमेश का कितना उधार बाकी है? | get_udhaar | get_udhaar | — | 1354 |
| 5 | hi-IN | आज का हिसाब बताओ | get_daily_summary | get_daily_summary | — | 1596 |
| 6 | en-IN | Add 2 kg Sugar to Ramesh's khata for 90 rup… | add_credit_entry | add_credit_entry | ok | 939 |
| 7 | en-IN | Ramesh's last entry total is wrong. Set the… | correct_last_entry | correct_last_entry | ok | 1029 |
| 8 | en-IN | Sunita's last payment is wrong. Set the pay… | correct_last_entry | correct_last_entry | ok | 883 |
| 9 | en-IN | Add 24 bottles of Cold Coffee to stock at 3… | record_stock_in | record_stock_in | — | 1048 |
| 10 | en-IN | Add 2 kilos of Maggi to Ramesh's khata for … | add_credit_entry | add_credit_entry | ok | 1164 |
| 11 | en-IN | Good morning, how are you today? | none | none | — | 975 |
| 12 | ta-IN | ரமேஷ் கணக்கில் 2 கிலோ Sugar போடுங்கள், 90 ர… | add_credit_entry | add_credit_entry | ok | 2286 |
| 13 | ta-IN | சுனிதா கணக்கில் 1 லிட்டர் Oil போடுங்கள். | add_credit_entry | add_credit_entry | ok | 2547 |
| 14 | ta-IN | மொத்த udhaar எவ்வளவு? | get_udhaar | get_udhaar | — | 1553 |
| 15 | ta-IN | ரமேஷ் 50 ரூபாய் udhaar payment செய்தார். | record_payment | record_payment | ok | 2022 |
| 16 | ta-IN | Sugar stock எவ்வளவு உள்ளது? | get_stock | get_stock | — | 1480 |
| 17 | te-IN | రమేష్ ఖాతాలో 2 కిలో Rice వేయండి, 110 రూపాయల… | add_credit_entry | add_credit_entry | ok | 3071 |
| 18 | te-IN | సునీత customer ledger చూపించండి. | get_customer_ledger | get_customer_ledger | — | 1693 |
| 19 | te-IN | Stock లో 10 కిలో Flour చేర్చండి, ఒక కిలో 42… | record_stock_in | record_stock_in | — | 2699 |
| 20 | te-IN | Sugar stock నుండి 2 కిలో తగ్గించండి, పాడైంద… | adjust_stock | adjust_stock | — | 1875 |
| 21 | te-IN | మొత్తం stock చూపించండి. | get_stock | get_stock | — | 3197 |
| 22 | bn-IN | রমেশের খাতায় 2 কেজি Flour লিখুন, 84 টাকা। | add_credit_entry | add_credit_entry | ok | 2359 |
| 23 | bn-IN | সুনিতার খাতায় 1 কেজি Sugar লিখুন। | add_credit_entry | add_credit_entry | fail: confirmation | 2149 |
| 24 | bn-IN | রমেশের খাতায় 2 কেজি Flour এবং 1 লিটার Oil … | add_credit_entry | add_credit_entry | ok | 2562 |
| 25 | bn-IN | আজকের হিসাব বলুন। | get_daily_summary | get_daily_summary | — | 1968 |
| 26 | bn-IN | রমেশ udhaar হিসেবে 50 টাকা payment করেছেন। | record_payment | record_payment | ok | 2332 |
| 27 | mr-IN | रमेशच्या खात्यात 2 किलो Sugar लिहा, 90 रुपय… | add_credit_entry | add_credit_entry | ok | 1652 |
| 28 | mr-IN | सुनीताच्या खात्यात 1 लिटर Oil लिहा. | add_credit_entry | add_credit_entry | ok | 1819 |
| 29 | mr-IN | निखिलच्या खात्यात 1 किलो Sugar लिहा, 45 रुप… | add_credit_entry | add_credit_entry | ok | 1790 |
| 30 | mr-IN | रमेशचा किती udhaar बाकी आहे? | get_udhaar | get_udhaar | — | 1395 |
| 31 | hi-IN | रमेश और सुनीता का कितना उधार बाकी है? | get_udhaar | get_udhaar | ok | 1716 |
| 32 | hi-IN | आटा और तेल कितना बचा है? | get_stock | get_stock | ok | 1470 |
| 33 | hi-IN | नहीं, रमेश ने 100 नहीं 80 रुपये दिए थे। | correct_last_entry | correct_last_entry | ok | 1511 |

Tool accuracy: 33/33
Write-field exact match: 21/22
Latency: p50 1718 ms, p95 3071 ms

## Failures

- #23 credit_without_price (bn-IN): expected tool add_credit_entry, got add_credit_entry; confirmation expected to contain "₹45", got "সুনিতা is a new customer. Say yes to add them, or no to cancel."
