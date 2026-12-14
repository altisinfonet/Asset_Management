/**
 * The billing details of our GST tax invoices (ED-85): the GST states (place of supply) and the countries the form
 * offers. `GST_STATES` mirrors apps/api/src/billing/gst.ts (the API refuses any other state code).
 */
export const GST_STATES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

/** India first (GST), then the countries our customers are most often in; any other ISO code is kept as it is. */
export const BILLING_COUNTRIES: readonly string[] = [
  'IN',
  'AE',
  'AU',
  'BD',
  'BH',
  'BT',
  'CA',
  'DE',
  'ES',
  'FR',
  'GB',
  'HK',
  'ID',
  'IE',
  'IT',
  'JP',
  'KE',
  'KW',
  'LK',
  'MU',
  'MV',
  'MY',
  'NG',
  'NL',
  'NP',
  'NZ',
  'OM',
  'PH',
  'QA',
  'SA',
  'SE',
  'SG',
  'TH',
  'TZ',
  'UG',
  'US',
  'VN',
  'ZA',
];

/** A GSTIN's shape (the API also checks the check character). */
export const GSTIN_SHAPE = /^[0-9]{2}[A-Z0-9]{13}$/;

/** The payer's mobile number as the API accepts it. */
export const PHONE_SHAPE = /^\+?[0-9]{8,15}$/;

/** The name of a country in the person's language ("IN" -> "India"), or the code. */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}
