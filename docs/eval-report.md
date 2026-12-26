# Evaluation report

Generated: 2026-12-26T13:01:19.008Z

Synthetic-voice evaluation: input audio was rendered by the pipeline's text-to-speech step, not recorded on a shop microphone. Latency is wall-clock milliseconds around the full utterance handler (speech-to-text, decisions gate, chat tool call, SQLite, translation, voice output).

| # | lang | text | expected tool | got tool | fields ok | ms |
|---:|---|---|---|---|---|---:|
| 1 | hi-IN | रमेश के खाते में 2 किलो आटा लिख दो, 84 रुपये | add_credit_entry | add_credit_entry | ok | 2080 |
| 2 | hi-IN | सुनीता के खाते में 1 लीटर तेल लिख दो | add_credit_entry | add_credit_entry | ok | 1845 |
| 3 | hi-IN | रमेश के खाते में 2 किलो आटा, 84 रुपये, 50 र… | add_credit_entry | add_credit_entry | ok | 1977 |
| 4 | hi-IN | रमेश का कितना उधार बाकी है? | get_udhaar | get_udhaar | — | 1448 |
| 5 | hi-IN | आज का हिसाब बताओ | get_daily_summary | get_daily_summary | — | 1705 |
| 6 | en-IN | Add 2 kg Sugar to Ramesh's khata for 90 rup… | add_credit_entry | add_credit_entry | ok | 1010 |
| 7 | en-IN | Ramesh's last entry total is wrong. Set the… | correct_last_entry | correct_last_entry | ok | 1130 |
| 8 | en-IN | Sunita's last payment is wrong. Set the pay… | correct_last_entry | correct_last_entry | ok | 904 |
| 9 | en-IN | Add 24 bottles of Cold Coffee to stock at 3… | record_stock_in | record_stock_in | — | 1076 |
| 10 | en-IN | Add 2 kilos of Maggi to Ramesh's khata for … | add_credit_entry | add_credit_entry | ok | 1581 |
| 11 | en-IN | Good morning, how are you today? | none | none | — | 643 |
| 12 | ta-IN | ரமேஷ் கணக்கில் 2 கிலோ Sugar போடுங்கள், 90 ர… | add_credit_entry | add_credit_entry | ok | 2444 |
| 13 | ta-IN | சுனிதா கணக்கில் 1 லிட்டர் Oil போடுங்கள். | add_credit_entry | add_credit_entry | ok | 2412 |
| 14 | ta-IN | மொத்த udhaar எவ்வளவு? | get_udhaar | get_udhaar | — | 1414 |
| 15 | ta-IN | ரமேஷ் 50 ரூபாய் udhaar payment செய்தார். | record_payment | record_payment | ok | 1961 |
| 16 | ta-IN | Sugar stock எவ்வளவு உள்ளது? | get_stock | get_stock | — | 1516 |
| 17 | te-IN | రమేష్ ఖాతాలో 2 కిలో Rice వేయండి, 110 రూపాయల… | add_credit_entry | add_credit_entry | ok | 2657 |
| 18 | te-IN | సునీత customer ledger చూపించండి. | get_customer_ledger | get_customer_ledger | — | 1681 |
| 19 | te-IN | Stock లో 10 కిలో Flour చేర్చండి, ఒక కిలో 42… | record_stock_in | record_stock_in | — | 2748 |
| 20 | te-IN | Sugar stock నుండి 2 కిలో తగ్గించండి, పాడైంద… | adjust_stock | adjust_stock | — | 1969 |
| 21 | te-IN | మొత్తం stock చూపించండి. | get_stock | get_stock | — | 3049 |
| 22 | bn-IN | রমেশের খাতায় 2 কেজি Flour লিখুন, 84 টাকা। | add_credit_entry | add_credit_entry | ok | 2480 |
| 23 | bn-IN | সুনিতার খাতায় 1 কেজি Sugar লিখুন। | add_credit_entry | add_credit_entry | fail: customer, confirmation | 2332 |
| 24 | bn-IN | রমেশের খাতায় 2 কেজি Flour এবং 1 লিটার Oil … | add_credit_entry | add_credit_entry | ok | 2495 |
| 25 | bn-IN | আজকের হিসাব বলুন। | get_daily_summary | get_daily_summary | — | 2226 |
| 26 | bn-IN | রমেশ udhaar হিসেবে 50 টাকা payment করেছেন। | record_payment | record_payment | ok | 2523 |
| 27 | mr-IN | रमेशच्या खात्यात 2 किलो Sugar लिहा, 90 रुपय… | add_credit_entry | add_credit_entry | ok | 2206 |
| 28 | mr-IN | सुनीताच्या खात्यात 1 लिटर Oil लिहा. | add_credit_entry | add_credit_entry | ok | 2396 |
| 29 | mr-IN | निखिलच्या खात्यात 1 किलो Sugar लिहा, 45 रुप… | add_credit_entry | add_credit_entry | ok | 2735 |
| 30 | mr-IN | रमेशचा किती udhaar बाकी आहे? | get_udhaar | get_udhaar | — | 1800 |

Tool accuracy: 30/30
Write-field exact match: 20/21
Latency: p50 1969 ms, p95 2748 ms

## Failures

- #23 credit_without_price (bn-IN): expected tool add_credit_entry, got add_credit_entry; customer got Sunita, expected সুনিতা | confirmation expected to contain "₹45", got "Sunita is a new customer. Say yes to add them, or no to cancel."
