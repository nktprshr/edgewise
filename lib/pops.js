// Airport codes used by CDNs to name their edge locations → [lat, lon, city].
// Coordinates are city-level (good enough for a map, not for navigation).
(function (root) {
  const P = {
    // India & South Asia
    BLR: [12.97, 77.59, 'Bengaluru'], BOM: [19.08, 72.88, 'Mumbai'], DEL: [28.61, 77.21, 'New Delhi'],
    MAA: [13.08, 80.27, 'Chennai'], HYD: [17.39, 78.49, 'Hyderabad'], CCU: [22.57, 88.36, 'Kolkata'],
    AMD: [23.02, 72.57, 'Ahmedabad'], COK: [9.93, 76.27, 'Kochi'], PNQ: [18.52, 73.86, 'Pune'],
    NAG: [21.15, 79.09, 'Nagpur'], BBI: [20.30, 85.82, 'Bhubaneswar'], IXC: [30.73, 76.78, 'Chandigarh'],
    PAT: [25.59, 85.14, 'Patna'], LKO: [26.85, 80.95, 'Lucknow'], JAI: [26.91, 75.79, 'Jaipur'],
    KNU: [26.45, 80.33, 'Kanpur'], GAU: [26.14, 91.74, 'Guwahati'], CMB: [6.93, 79.86, 'Colombo'],
    DAC: [23.81, 90.41, 'Dhaka'], KTM: [27.72, 85.32, 'Kathmandu'], KHI: [24.86, 67.01, 'Karachi'],
    LHE: [31.55, 74.34, 'Lahore'], ISB: [33.68, 73.05, 'Islamabad'],
    // Middle East
    DXB: [25.20, 55.27, 'Dubai'], AUH: [24.45, 54.38, 'Abu Dhabi'], FJR: [25.12, 56.33, 'Fujairah'],
    DOH: [25.29, 51.53, 'Doha'], BAH: [26.23, 50.59, 'Bahrain'], MCT: [23.59, 58.41, 'Muscat'],
    RUH: [24.71, 46.68, 'Riyadh'], JED: [21.49, 39.19, 'Jeddah'], DMM: [26.43, 50.10, 'Dammam'],
    KWI: [29.38, 47.99, 'Kuwait City'], TLV: [32.09, 34.78, 'Tel Aviv'], AMM: [31.95, 35.93, 'Amman'],
    IST: [41.01, 28.98, 'Istanbul'],
    // East & Southeast Asia
    SIN: [1.35, 103.82, 'Singapore'], HKG: [22.32, 114.17, 'Hong Kong'], NRT: [35.68, 139.69, 'Tokyo'],
    HND: [35.68, 139.69, 'Tokyo'], TYO: [35.68, 139.69, 'Tokyo'], KIX: [34.69, 135.50, 'Osaka'],
    ITM: [34.69, 135.50, 'Osaka'], ICN: [37.57, 126.98, 'Seoul'], TPE: [25.03, 121.57, 'Taipei'],
    BKK: [13.76, 100.50, 'Bangkok'], KUL: [3.14, 101.69, 'Kuala Lumpur'], CGK: [-6.21, 106.85, 'Jakarta'],
    MNL: [14.60, 120.98, 'Manila'], SGN: [10.82, 106.63, 'Ho Chi Minh City'], HAN: [21.03, 105.85, 'Hanoi'],
    PEK: [39.90, 116.40, 'Beijing'], PVG: [31.23, 121.47, 'Shanghai'], SHA: [31.23, 121.47, 'Shanghai'],
    CAN: [23.13, 113.26, 'Guangzhou'], SZX: [22.54, 114.06, 'Shenzhen'], PNH: [11.56, 104.92, 'Phnom Penh'],
    RGN: [16.87, 96.20, 'Yangon'], ULN: [47.89, 106.91, 'Ulaanbaatar'],
    // Oceania
    SYD: [-33.87, 151.21, 'Sydney'], MEL: [-37.81, 144.96, 'Melbourne'], BNE: [-27.47, 153.03, 'Brisbane'],
    PER: [-31.95, 115.86, 'Perth'], ADL: [-34.93, 138.60, 'Adelaide'], AKL: [-36.85, 174.76, 'Auckland'],
    // Europe
    LHR: [51.51, -0.13, 'London'], LGW: [51.51, -0.13, 'London'], LCY: [51.51, -0.13, 'London'],
    STN: [51.51, -0.13, 'London'], LON: [51.51, -0.13, 'London'], MAN: [53.48, -2.24, 'Manchester'],
    EDI: [55.95, -3.19, 'Edinburgh'], DUB: [53.35, -6.26, 'Dublin'], AMS: [52.37, 4.90, 'Amsterdam'],
    FRA: [50.11, 8.68, 'Frankfurt'], MUC: [48.14, 11.58, 'Munich'], BER: [52.52, 13.40, 'Berlin'],
    TXL: [52.52, 13.40, 'Berlin'], HAM: [53.55, 9.99, 'Hamburg'], DUS: [51.23, 6.78, 'Düsseldorf'],
    CDG: [48.86, 2.35, 'Paris'], PAR: [48.86, 2.35, 'Paris'], MRS: [43.30, 5.37, 'Marseille'],
    MAD: [40.42, -3.70, 'Madrid'], BCN: [41.39, 2.17, 'Barcelona'], LIS: [38.72, -9.14, 'Lisbon'],
    MXP: [45.46, 9.19, 'Milan'], MIL: [45.46, 9.19, 'Milan'], FCO: [41.90, 12.50, 'Rome'],
    PMO: [38.12, 13.36, 'Palermo'], ZRH: [47.38, 8.54, 'Zurich'], GVA: [46.20, 6.14, 'Geneva'],
    VIE: [48.21, 16.37, 'Vienna'], PRG: [50.08, 14.44, 'Prague'], WAW: [52.23, 21.01, 'Warsaw'],
    BUD: [47.50, 19.04, 'Budapest'], OTP: [44.43, 26.10, 'Bucharest'], SOF: [42.70, 23.32, 'Sofia'],
    ATH: [37.98, 23.73, 'Athens'], CPH: [55.68, 12.57, 'Copenhagen'], ARN: [59.33, 18.07, 'Stockholm'],
    OSL: [59.91, 10.75, 'Oslo'], HEL: [60.17, 24.94, 'Helsinki'], BRU: [50.85, 4.35, 'Brussels'],
    KBP: [50.45, 30.52, 'Kyiv'], RIX: [56.95, 24.11, 'Riga'], VNO: [54.69, 25.28, 'Vilnius'],
    TLL: [59.44, 24.75, 'Tallinn'], ZAG: [45.81, 15.98, 'Zagreb'], BEG: [44.79, 20.45, 'Belgrade'],
    LED: [59.93, 30.34, 'St Petersburg'], DME: [55.76, 37.62, 'Moscow'], SVO: [55.76, 37.62, 'Moscow'],
    // North America
    IAD: [39.04, -77.49, 'Ashburn, VA'], DCA: [38.90, -77.04, 'Washington DC'], JFK: [40.71, -74.01, 'New York'],
    EWR: [40.71, -74.01, 'New York'], LGA: [40.71, -74.01, 'New York'], NYC: [40.71, -74.01, 'New York'],
    BOS: [42.36, -71.06, 'Boston'], PHL: [39.95, -75.17, 'Philadelphia'], ORD: [41.88, -87.63, 'Chicago'],
    CHI: [41.88, -87.63, 'Chicago'], ATL: [33.75, -84.39, 'Atlanta'], MIA: [25.76, -80.19, 'Miami'],
    DFW: [32.78, -96.80, 'Dallas'], IAH: [29.76, -95.37, 'Houston'], DEN: [39.74, -104.99, 'Denver'],
    PHX: [33.45, -112.07, 'Phoenix'], LAX: [34.05, -118.24, 'Los Angeles'], SFO: [37.77, -122.42, 'San Francisco'],
    SJC: [37.34, -121.89, 'San Jose'], SEA: [47.61, -122.33, 'Seattle'], PDX: [45.52, -122.68, 'Portland'],
    SLC: [40.76, -111.89, 'Salt Lake City'], MSP: [44.98, -93.27, 'Minneapolis'], DTW: [42.33, -83.05, 'Detroit'],
    CLE: [41.50, -81.69, 'Cleveland'], CLT: [35.23, -80.84, 'Charlotte'], MCI: [39.10, -94.58, 'Kansas City'],
    LAS: [36.17, -115.14, 'Las Vegas'], HNL: [21.31, -157.86, 'Honolulu'], ANC: [61.22, -149.90, 'Anchorage'],
    YYZ: [43.65, -79.38, 'Toronto'], YUL: [45.50, -73.57, 'Montreal'], YVR: [49.28, -123.12, 'Vancouver'],
    YYC: [51.05, -114.07, 'Calgary'], MEX: [19.43, -99.13, 'Mexico City'], QRO: [20.59, -100.39, 'Querétaro'],
    // South America
    GRU: [-23.55, -46.63, 'São Paulo'], GIG: [-22.91, -43.17, 'Rio de Janeiro'], EZE: [-34.60, -58.38, 'Buenos Aires'],
    SCL: [-33.45, -70.67, 'Santiago'], BOG: [4.71, -74.07, 'Bogotá'], LIM: [-12.05, -77.04, 'Lima'],
    // Africa
    JNB: [-26.20, 28.05, 'Johannesburg'], CPT: [-33.92, 18.42, 'Cape Town'], LOS: [6.52, 3.38, 'Lagos'],
    NBO: [-1.29, 36.82, 'Nairobi'], CAI: [30.04, 31.24, 'Cairo'], CMN: [33.57, -7.59, 'Casablanca'],
    ACC: [5.60, -0.19, 'Accra'], MBA: [-4.04, 39.67, 'Mombasa'],
  };

  // Great-circle distance in km.
  function distanceKm(a, b) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  // Physics floor: light in fibre travels ~200,000 km/s; a round trip covers the distance twice.
  function minRttMs(km) { return (2 * km) / 200; }

  root.EdgewisePOPS = { POPS: P, get: (code) => P[code] || null, distanceKm, minRttMs };
})(typeof self !== 'undefined' ? self : globalThis);
